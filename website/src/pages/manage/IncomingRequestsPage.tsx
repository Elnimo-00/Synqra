import { useQuery } from "@tanstack/react-query";
import { incomingRequestsApi } from "../../api/incomingRequests.api";
import { useAuth } from "../../auth/AuthProvider";
import { PageHeader } from "../../components/layout/PageHeader";
import { EmptyState } from "../../components/ui/EmptyState";
import { Skeleton } from "../../components/ui/Skeleton";
import { IncomingRequestCard } from "../../components/domain/IncomingRequestCard";
import { env } from "../../config/env";
export function IncomingRequestsPage() {
  const { accessToken } = useAuth();
  const query = useQuery({ queryKey: ["incoming-requests", "PENDING"], queryFn: () => incomingRequestsApi.list(accessToken ?? "", "PENDING"), enabled: Boolean(accessToken), refetchInterval: env.pollIntervalMs });
  return <><PageHeader title="Incoming requests" subtitle="SOS requests are shown first. This page polls only while mounted." />{query.isLoading ? <Skeleton className="route-skeleton" /> : query.data?.length ? <div className="card-grid">{query.data.map((request) => <IncomingRequestCard key={request.request_id} request={request} />)}</div> : <EmptyState title="No pending incoming requests" description="Eligible requests targeted to your hospital will appear here." />}</>;
}
