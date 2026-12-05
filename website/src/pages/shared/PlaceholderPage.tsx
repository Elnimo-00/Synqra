import type { ReactNode } from "react";
import { PageHeader } from "../../components/layout/PageHeader";
import { Card } from "../../components/ui/Card";
import { Chip } from "../../components/ui/Chip";
export function PlaceholderPage({ title, description, children, status = "Foundation ready" }: { title: string; description: string; children?: ReactNode; status?: string }) {
  return <><PageHeader title={title} subtitle={description} /><Card><Chip variant="info">{status}</Chip><div className="placeholder-copy">{children ?? <p>This route is wired to the correct portal layout and ready for its API-backed workflow.</p>}</div></Card></>;
}
