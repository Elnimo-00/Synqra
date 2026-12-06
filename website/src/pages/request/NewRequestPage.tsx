import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarClock, Check, ClipboardList, FileText, LoaderCircle, PackageSearch, Search, Send, Siren } from "lucide-react";
import { useMemo, useRef, useState, type FormEvent, type SyntheticEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ApiError } from "../../api/client";
import { catalogApi } from "../../api/catalog.api";
import { requestsApi } from "../../api/requests.api";
import { useAuth } from "../../auth/AuthProvider";
import { PageHeader } from "../../components/layout/PageHeader";
import { Button } from "../../components/ui/Button";
import { Callout } from "../../components/ui/Callout";
import { Card } from "../../components/ui/Card";
import { Input } from "../../components/ui/Input";
import { Skeleton } from "../../components/ui/Skeleton";
import { SuggestionsPanel } from "../../components/domain/SuggestionsPanel";
import type { RequestUrgency, SupplyRequest } from "../../types/requests";

interface FormState { itemId: number | null; quantity: string; urgency: RequestUrgency; neededBy: string; description: string; notes: string; }
const initialForm: FormState = { itemId: null, quantity: "", urgency: "NORMAL", neededBy: "", description: "", notes: "" };

/** Wizard steps mirror the form, top to bottom. Each one maps to a `data-step` section below. */
type StepKey = "item" | "quantity" | "priority" | "context" | "submit";
type StepState = "done" | "current" | "upcoming" | "error" | "skipped";
const STEP_ORDER: StepKey[] = ["item", "quantity", "priority", "context", "submit"];
const isWholePositive = (value: string) => /^\s*\d+\s*$/.test(value) && Number(value) > 0;
const formatNeededBy = (value: string) => { const date = new Date(value); return Number.isNaN(date.getTime()) ? "" : new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(date); };

export function NewRequestPage() {
  const { accessToken, user } = useAuth();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const startsAsSos = searchParams.get("urgency") === "SOS";
  const [form, setForm] = useState<FormState>(() => ({ ...initialForm, urgency: startsAsSos ? "SOS" : "NORMAL" }));
  const [category, setCategory] = useState("All");
  const [search, setSearch] = useState("");
  const [errors, setErrors] = useState<{ item?: string; quantity?: string; neededBy?: string }>({});
  const [created, setCreated] = useState<SupplyRequest | null>(null);
  const [priorityChosen, setPriorityChosen] = useState(startsAsSos);
  const [focusedStep, setFocusedStep] = useState<StepKey | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const catalogQuery = useQuery({ queryKey: ["catalog-items"], queryFn: () => catalogApi.list(accessToken ?? ""), enabled: Boolean(accessToken) });
  const items = useMemo(() => catalogQuery.data?.filter((item) => item.active !== false) ?? [], [catalogQuery.data]);
  const categories = useMemo(() => ["All", ...Array.from(new Set(items.map((item) => item.category)))], [items]);
  const visibleItems = items.filter((item) => (category === "All" || item.category === category) && item.name.toLowerCase().includes(search.toLowerCase()));
  const selectedItem = items.find((item) => item.id === form.itemId);
  const createMutation = useMutation({
    mutationFn: () => requestsApi.create(accessToken ?? "", { item_id: form.itemId!, quantity: Number(form.quantity), urgency: form.urgency, ...(form.neededBy ? { needed_by: new Date(form.neededBy).toISOString() } : {}), ...(form.description.trim() ? { original_request_text: form.description.trim() } : {}), ...(form.notes.trim() ? { notes: form.notes.trim() } : {}) }),
    onSuccess: async (request) => { setCreated(request); await queryClient.invalidateQueries({ queryKey: ["my-requests"] }); },
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const nextErrors: typeof errors = {};
    const quantity = Number(form.quantity);
    if (!form.itemId) nextErrors.item = "Choose one catalog item.";
    if (!Number.isInteger(quantity) || quantity <= 0) nextErrors.quantity = "Enter a positive whole number.";
    if (form.neededBy && Number.isNaN(new Date(form.neededBy).getTime())) nextErrors.neededBy = "Enter a valid date and time.";
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length === 0) createMutation.mutate();
  };
  const reset = () => { setForm({ ...initialForm, urgency: startsAsSos ? "SOS" : "NORMAL" }); setCreated(null); setErrors({}); setCategory("All"); setSearch(""); setPriorityChosen(startsAsSos); setFocusedStep(null); createMutation.reset(); };
  const setUrgency = (urgency: RequestUrgency) => {
    setPriorityChosen(true);
    setForm((value) => ({ ...value, urgency }));
    setSearchParams(urgency === "SOS" ? { urgency: "SOS" } : {}, { replace: true });
  };

  // ---- Wizard: derived from the form on every render, so it moves with the fields ----
  const hasContext = Boolean(form.description.trim() || form.notes.trim());
  const complete: Record<StepKey, boolean> = {
    item: Boolean(selectedItem),
    quantity: isWholePositive(form.quantity),
    priority: priorityChosen || Boolean(form.neededBy),
    context: hasContext,
    submit: false,
  };
  const firstOpen = (["item", "quantity", "priority"] as StepKey[]).find((key) => !complete[key]) ?? "submit";
  // The optional context step is current only while the person is in it; otherwise follow the first open required step.
  const currentStep: StepKey = focusedStep === "context" ? "context" : firstOpen;
  const stepError: Partial<Record<StepKey, boolean>> = { item: Boolean(errors.item), quantity: Boolean(errors.quantity), priority: Boolean(errors.neededBy) };
  const stepState = (key: StepKey): StepState => {
    if (stepError[key]) return "error";
    if (key === currentStep) return "current";
    if (complete[key]) return "done";
    if (key === "context" && STEP_ORDER.indexOf(currentStep) > STEP_ORDER.indexOf("context")) return "skipped";
    return "upcoming";
  };
  const stepHint: Record<StepKey, string> = {
    item: selectedItem ? `${selectedItem.name} · ${selectedItem.category}` : "Pick one item from the catalog",
    quantity: complete.quantity ? `${Number(form.quantity).toLocaleString()} ${selectedItem?.unit ?? "units"}` : form.quantity.trim() ? "Use a whole number above 0" : `How many ${selectedItem?.unit ?? "units"} you need`,
    priority: complete.priority ? `${form.urgency === "SOS" ? "SOS" : "Normal"}${form.neededBy ? ` · by ${formatNeededBy(form.neededBy)}` : " · no deadline"}` : "Normal or SOS, and an optional deadline",
    context: hasContext ? [form.description.trim() && "Description added", form.notes.trim() && "Notes added"].filter(Boolean).join(" · ") : "Optional: description and notes",
    submit: createMutation.isPending ? "Matching nearby hospitals…" : firstOpen === "submit" ? "Ready to send" : "Nearby hospitals with enough stock get it",
  };
  const stepTitle: Record<StepKey, string> = { item: "Choose an item", quantity: "Set the quantity", priority: "Priority and timing", context: "Add context", submit: "Submit and match" };
  const trackFocus = (event: SyntheticEvent) => {
    const key = (event.target as HTMLElement).closest<HTMLElement>("[data-step]")?.dataset.step as StepKey | undefined;
    if (key) setFocusedStep(key);
  };
  const goToStep = (key: StepKey) => {
    const section = formRef.current?.querySelector<HTMLElement>(`[data-step="${key}"]`);
    if (!section) return;
    section.scrollIntoView({ behavior: "smooth", block: "center" });
    section.querySelector<HTMLElement>("input, textarea, button[aria-checked='true'], button")?.focus({ preventScroll: true });
    setFocusedStep(key);
  };

  if (catalogQuery.isLoading) return <><PageHeader title="New supply request" /><Skeleton className="request-form-skeleton" /></>;
  if (catalogQuery.isError) return <><PageHeader title="New supply request" /><Callout variant="alert" title="The catalog couldn't load">Check the API connection and try again.</Callout></>;
  if (created) return <><PageHeader title="Request sent" subtitle="Matching has finished and your request is now being tracked." /><Card className="request-success-card"><span className="request-success-card__icon"><Check aria-hidden="true" /></span><h2>{selectedItem?.name ?? created.item?.name ?? created.item_name}</h2><p>{created.quantity.toLocaleString()} {selectedItem?.unit ?? created.unit}</p><Callout variant={created.matched_hospitals ? "success" : "warning"} title={created.matched_hospitals ? `Sent to ${created.matched_hospitals} nearby hospital${created.matched_hospitals === 1 ? "" : "s"}` : "No current match"}>{created.matched_hospitals ? "We'll update your request as soon as a hospital accepts it." : "Nobody nearby has enough stock right now. The request remains open and visible in your history."}</Callout><div className="request-success-card__actions"><Link className="button button--primary button--md" to="/request/history">Track request</Link><Button variant="secondary" onClick={reset}>Create another</Button></div></Card></>;

  return <><PageHeader title="New supply request" subtitle={`${user?.name ?? "Your hospital"} · One item per request.`} actions={<Link className="button button--secondary button--md" to="/request/history"><ClipboardList aria-hidden="true" />View Past Requests</Link>} /><SuggestionsPanel compact /><div className="request-builder">
    <Card className="request-steps" title="Request details"><ol aria-label="Request progress">{STEP_ORDER.map((key, index) => { const state = stepState(key); return <li key={key} className={`request-step request-step--${state} ${key === "submit" && createMutation.isPending ? "request-step--busy" : ""}`}><button type="button" onClick={() => goToStep(key)} aria-current={state === "current" ? "step" : undefined} disabled={key === "submit" && firstOpen !== "submit"}><span className="request-step__dot" aria-hidden="true">{state === "done" ? <Check /> : key === "submit" && createMutation.isPending ? <LoaderCircle className="button__spinner" /> : index + 1}</span><span className="request-step__text"><strong>{stepTitle[key]}</strong><small>{stepHint[key]}</small></span><span className="sr-only">{state === "done" ? "(done)" : state === "current" ? "(current step)" : state === "error" ? "(needs attention)" : state === "skipped" ? "(skipped, optional)" : ""}</span></button></li>; })}</ol><Callout title="Contract rule">A request contains one item and must be fulfilled in full. Create another request for a second item.</Callout></Card>
    <form ref={formRef} className="request-form" onSubmit={submit} onFocus={trackFocus} onPointerDown={trackFocus} noValidate>
      <Card title="What do you need?" subtitle="Search the live catalog, then enter a whole-number quantity." actions={<label className="request-catalog-search"><Search aria-hidden="true" /><span className="sr-only">Search catalog</span><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search items…" /></label>}><div data-step="item"><div className="request-category-tabs" aria-label="Catalog category" style={{ gridTemplateColumns: `repeat(${categories.length}, minmax(0, 1fr))` }}>{categories.map((value) => <button type="button" key={value} className={category === value ? "active" : ""} title={value} onClick={() => setCategory(value)}>{value}</button>)}</div><div className="request-item-grid" role="radiogroup" aria-label="Catalog items">{visibleItems.map((item) => <button type="button" role="radio" aria-checked={form.itemId === item.id} className={form.itemId === item.id ? "selected" : ""} key={item.id} onClick={() => { setForm((value) => ({ ...value, itemId: item.id })); setErrors((value) => ({ ...value, item: undefined })); }}><PackageSearch aria-hidden="true" /><span><strong>{item.name}</strong><small>{item.category} · {item.unit}</small></span>{form.itemId === item.id && <Check aria-hidden="true" />}</button>)}</div>{visibleItems.length === 0 && <p className="request-empty-catalog">No catalog items match that search.</p>}{errors.item && <p className="request-field-error" role="alert">{errors.item}</p>}</div><div className="request-quantity-row" data-step="quantity"><Input label={`Quantity${selectedItem ? ` (${selectedItem.unit})` : ""}`} inputMode="numeric" min="1" step="1" value={form.quantity} onChange={(event) => { setForm((value) => ({ ...value, quantity: event.target.value })); setErrors((value) => ({ ...value, quantity: undefined })); }} placeholder="e.g. 25" error={errors.quantity} required /><div className="request-selection-summary"><span>Selected item</span><strong>{selectedItem?.name ?? "None yet"}</strong><small>{selectedItem ? `Backend item_id: ${selectedItem.id}` : "Choose from the catalog above"}</small></div></div></Card>
      <Card title="When do you need it?" subtitle="SOS requests are prioritized but follow the same matching rules." data-step="priority"><div className="request-priority-grid"><button type="button" className={form.urgency === "NORMAL" ? "selected" : ""} onClick={() => setUrgency("NORMAL")}><CalendarClock aria-hidden="true" /><span><strong>Normal request</strong><small>Standard coordination and matching</small></span></button><button type="button" className={form.urgency === "SOS" ? "selected urgent" : "urgent"} onClick={() => setUrgency("SOS")}><Siren aria-hidden="true" /><span><strong>Emergency / SOS</strong><small>Place this request first for recipients</small></span></button></div><Input label="Needed by (optional)" type="datetime-local" value={form.neededBy} onChange={(event) => { setForm((value) => ({ ...value, neededBy: event.target.value })); setErrors((value) => ({ ...value, neededBy: undefined })); }} error={errors.neededBy} /></Card>
      <Card title="Add context" subtitle="These optional fields help the receiving hospital understand the need." data-step="context"><label className="field"><span>Request description</span><textarea rows={3} value={form.description} onChange={(event) => setForm((value) => ({ ...value, description: event.target.value }))} placeholder="Describe the clinical need or situation…" /></label><label className="field"><span>Notes for receiving hospitals</span><textarea rows={3} value={form.notes} onChange={(event) => setForm((value) => ({ ...value, notes: event.target.value }))} placeholder="Handling details, timing, or contact instructions…" /></label></Card>
      {createMutation.isError && <Callout variant="alert" title="Request wasn't sent">{createMutation.error instanceof ApiError ? createMutation.error.detail : "The server couldn't create this request. Try again."}</Callout>}
      <div className="request-submit-bar" data-step="submit"><div><FileText aria-hidden="true" /><span><strong>{selectedItem?.name ?? "Choose an item"}</strong><small>{form.quantity || "0"} {selectedItem?.unit ?? "units"} · {form.urgency === "SOS" ? "SOS" : "Normal"}</small></span></div><Button type="submit" size="lg" loading={createMutation.isPending}><Send aria-hidden="true" />{createMutation.isPending ? "Matching nearby hospitals…" : "Submit request"}</Button></div>
    </form></div></>;
}
