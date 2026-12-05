import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, CircleAlert, Download, FileSpreadsheet, FileText, RotateCcw, Upload, X } from "lucide-react";
import { useEffect, useId, useRef, useState, type DragEvent } from "react";
import { ApiError } from "../../api/client";
import { inventoryApi } from "../../api/inventory.api";
import { useAuth } from "../../auth/AuthProvider";
import type { InventoryRecord, InventoryUploadKind, InventoryUploadResult } from "../../types/inventory";
import { Button } from "../ui/Button";
import { Chip } from "../ui/Chip";

/** Client-side guard only. The backend still validates the file. */
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

const KIND = {
  csv: {
    title: "Upload a CSV",
    extension: ".csv",
    accept: ".csv,text/csv",
    mimes: ["text/csv", "application/csv", "application/vnd.ms-excel", "text/plain", ""],
    icon: FileSpreadsheet,
    hint: "Columns: item (catalog name) or item_id, and quantity. One row per item.",
  },
  pdf: {
    title: "Upload a PDF",
    extension: ".pdf",
    accept: ".pdf,application/pdf",
    mimes: ["application/pdf", ""],
    icon: FileText,
    hint: "A stock report or count sheet listing item names and quantities.",
  },
} as const;

interface CsvPreview { rows: number; problem: string | null; }

const formatBytes = (bytes: number) => bytes < 1024 ? `${bytes} B` : bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;

function validateFile(file: File, kind: InventoryUploadKind): string | null {
  const spec = KIND[kind];
  if (!file.name.toLowerCase().endsWith(spec.extension) || !(spec.mimes as readonly string[]).includes(file.type)) {
    return `That's not a ${kind.toUpperCase()} file. Choose a file that ends in ${spec.extension}.`;
  }
  if (file.size === 0) return "This file is empty.";
  if (file.size > MAX_UPLOAD_BYTES) return `This file is ${formatBytes(file.size)}. The limit is ${formatBytes(MAX_UPLOAD_BYTES)}.`;
  return null;
}

/** Light read of the header so people catch a wrong file before sending it. The backend is the source of truth. */
async function previewCsv(file: File): Promise<CsvPreview> {
  const text = await file.text();
  const lines = text.split(/\r?\n/).filter((line) => line.trim() !== "");
  const header = (lines[0] ?? "").split(",").map((cell) => cell.trim().replace(/^"|"$/g, "").toLowerCase());
  const hasItem = header.includes("item") || header.includes("item_id");
  const hasQuantity = header.includes("quantity");
  const problem = !hasItem || !hasQuantity
    ? `The first row should name the columns. We couldn't find ${[!hasItem && "item or item_id", !hasQuantity && "quantity"].filter(Boolean).join(" and ")}.`
    : null;
  return { rows: Math.max(0, lines.length - 1), problem };
}

function downloadTemplate(inventory: InventoryRecord[]) {
  const quote = (value: string) => (/[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);
  const rows = inventory.length
    ? inventory.map((record) => `${quote(record.item.name)},${record.quantity_available}`)
    : ["O negative blood,20", "N95 respirators,1500"];
  const blob = new Blob([["item,quantity", ...rows].join("\n") + "\n"], { type: "text/csv" });
  const url = URL.createObjectURL(blob);
  const link = Object.assign(document.createElement("a"), { href: url, download: "inventory-template.csv" });
  link.click();
  URL.revokeObjectURL(url);
}

interface InventoryUploadDialogProps {
  kind: InventoryUploadKind;
  inventory: InventoryRecord[];
  onClose: () => void;
  onUploaded: (result: InventoryUploadResult, file: File) => void;
}

export function InventoryUploadDialog({ kind, inventory, onClose, onUploaded }: InventoryUploadDialogProps) {
  const spec = KIND[kind];
  const { accessToken } = useAuth();
  const queryClient = useQueryClient();
  const titleId = useId();
  const inputId = useId();
  const dialogRef = useRef<HTMLElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [preview, setPreview] = useState<CsvPreview | null>(null);
  const [dragging, setDragging] = useState(false);
  const [result, setResult] = useState<InventoryUploadResult | null>(null);

  const upload = useMutation({
    mutationFn: (selected: File) => inventoryApi.upload(accessToken!, selected),
    onSuccess: async (response, selected) => {
      setResult(response);
      onUploaded(response, selected);
      // Quantities changed, so my_available_quantity on incoming requests may have changed too.
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["inventory"] }),
        queryClient.invalidateQueries({ queryKey: ["incoming-requests"] }),
      ]);
    },
  });
  const busy = upload.isPending;

  // Focus management: focus the dialog on open, trap Tab, return focus to the opener on close.
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    dialogRef.current?.querySelector<HTMLElement>("[data-autofocus]")?.focus();
    return () => opener?.focus();
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy) { event.preventDefault(); onClose(); }
      if (event.key !== "Tab" || !dialogRef.current) return;
      const focusable = [...dialogRef.current.querySelectorAll<HTMLElement>("button:not([disabled]), [href], input:not([disabled]), [tabindex]:not([tabindex='-1'])")].filter((element) => element.offsetParent !== null || element === inputRef.current);
      const first = focusable[0], last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [busy, onClose]);

  const choose = async (selected: File | undefined) => {
    if (!selected) return;
    upload.reset(); setResult(null);
    const problem = validateFile(selected, kind);
    setFile(selected); setFileError(problem); setPreview(null);
    if (!problem && kind === "csv") setPreview(await previewCsv(selected));
  };

  const clearFile = () => {
    setFile(null); setFileError(null); setPreview(null); upload.reset(); setResult(null);
    if (inputRef.current) inputRef.current.value = "";
  };

  const onDrop = (event: DragEvent<HTMLLabelElement>) => {
    event.preventDefault(); setDragging(false);
    if (event.dataTransfer.files.length > 1) { setFile(null); setFileError("Drop one file at a time."); return; }
    void choose(event.dataTransfer.files[0]);
  };

  const apiError = upload.error instanceof ApiError ? upload.error : null;
  const errorText = upload.error ? (apiError?.detail ?? "We couldn't reach the server. Check your connection and try again.") : null;
  const errorTitle = apiError?.status === 422 || apiError?.status === 400 ? "The file couldn't be read" : apiError?.status === 403 ? "You can't update inventory" : apiError?.status === 413 ? "The file is too large" : "Upload failed";
  const canUpload = Boolean(file) && !fileError && !busy && !result;
  const FileIcon = spec.icon;

  return <div className="manage-dialog-scrim" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose(); }}>
    <section ref={dialogRef} className="manage-dialog upload-dialog" role="dialog" aria-modal="true" aria-labelledby={titleId} aria-busy={busy}>
      <header>
        <div><h2 id={titleId}>{spec.title}</h2><p>Update many items at once. Each row sets that item's quantity available to share.</p></div>
        <button className="icon-button" aria-label="Close" onClick={onClose} disabled={busy}><X aria-hidden="true" /></button>
      </header>

      <div className="upload-dialog__body">
        {!result && <>
          <label
            htmlFor={inputId}
            className={`file-drop ${dragging ? "file-drop--over" : ""} ${busy ? "file-drop--disabled" : ""}`}
            onDragOver={(event) => { event.preventDefault(); if (!busy) setDragging(true); }}
            onDragLeave={() => setDragging(false)}
            onDrop={busy ? (event) => event.preventDefault() : onDrop}
          >
            <span className="file-drop__icon"><Upload aria-hidden="true" /></span>
            <strong>Drop a {kind.toUpperCase()} here or <span className="file-drop__browse">browse</span></strong>
            <small>{spec.hint} Up to {formatBytes(MAX_UPLOAD_BYTES)}.</small>
            <input
              ref={inputRef} id={inputId} type="file" accept={spec.accept} className="sr-only" disabled={busy} data-autofocus
              aria-describedby={fileError ? `${inputId}-error` : undefined}
              onChange={(event) => void choose(event.target.files?.[0])}
            />
          </label>

          {kind === "csv" && <div className="upload-dialog__template">
            <span>Need the format? <code>item,quantity</code> then one row per item.</span>
            <Button type="button" variant="link" size="sm" onClick={() => downloadTemplate(inventory)}><Download aria-hidden="true" />Download template</Button>
          </div>}

          {file && <div className={`file-row ${fileError ? "file-row--error" : ""}`}>
            <span className="file-row__icon"><FileIcon aria-hidden="true" /></span>
            <div className="file-row__text">
              <strong title={file.name}>{file.name}</strong>
              <small>{formatBytes(file.size)}</small>
            </div>
            {!fileError && preview && (preview.problem ? <Chip variant="warn">Check columns</Chip> : <Chip variant="info">{preview.rows} row{preview.rows === 1 ? "" : "s"}</Chip>)}
            {!fileError && kind === "pdf" && <Chip variant="info">PDF</Chip>}
            {fileError && <Chip variant="alert">Can't upload</Chip>}
            <button type="button" className="icon-button file-row__remove" aria-label={`Remove ${file.name}`} onClick={clearFile} disabled={busy}><X aria-hidden="true" /></button>
          </div>}
          {fileError && <p className="field__error upload-dialog__msg" id={`${inputId}-error`} role="alert">{fileError}</p>}
          {!fileError && preview?.problem && <p className="upload-dialog__msg upload-dialog__msg--warn">{preview.problem} You can still upload it; rows we can't read will be listed as skipped.</p>}

          {errorText && <div className="upload-result upload-result--alert" role="alert">
            <CircleAlert aria-hidden="true" /><div><strong>{errorTitle}</strong><span>{errorText}</span></div>
          </div>}
        </>}

        {result && <div aria-live="polite">
          <div className={`upload-result ${result.updated ? "upload-result--ok" : "upload-result--warn"}`}>
            {result.updated ? <CheckCircle2 aria-hidden="true" /> : <CircleAlert aria-hidden="true" />}
            <div>
              <strong>{result.updated ? `Updated ${result.updated} item${result.updated === 1 ? "" : "s"}` : "No items were updated"}</strong>
              <span>{file?.name}{result.skipped.length ? ` · ${result.skipped.length} row${result.skipped.length === 1 ? "" : "s"} skipped` : " · every row was applied"}</span>
            </div>
          </div>
          {result.skipped.length > 0 && <div className="skipped-table">
            <p>Skipped rows. Fix these in the file and upload it again, or update them one by one.</p>
            <table>
              <thead><tr><th scope="col">Line</th><th scope="col">Reason</th></tr></thead>
              <tbody>{result.skipped.map((row, index) => <tr key={`${row.line}-${index}`}><td>{row.line}</td><td>{row.reason}</td></tr>)}</tbody>
            </table>
          </div>}
        </div>}
      </div>

      <footer className="upload-dialog__footer">
        {result
          ? <><Button type="button" variant="secondary" onClick={clearFile}><RotateCcw aria-hidden="true" />Upload another</Button><Button type="button" onClick={onClose}>Done</Button></>
          : <><Button type="button" variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button><Button type="button" onClick={() => file && upload.mutate(file)} disabled={!canUpload} loading={busy}>{busy ? "Uploading…" : errorText ? "Try again" : `Upload ${kind.toUpperCase()}`}</Button></>}
      </footer>
    </section>
  </div>;
}
