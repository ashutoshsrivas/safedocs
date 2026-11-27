import { CheckCircle2, CircleDashed, Clock, Loader2, ShieldX, TriangleAlert } from "lucide-react";
import { PIPELINE_STATUS_LABELS, type DocumentStatus, type PipelineStatus } from "@/lib/constants";
import { Badge } from "@/components/ui/primitives";

export function PipelineBadge({ status }: { status: PipelineStatus }) {
  switch (status) {
    case "ANCHORED":
      return (
        <Badge tone="seal">
          <CheckCircle2 className="size-3" aria-hidden /> On blockchain
        </Badge>
      );
    case "FAILED":
      return (
        <Badge tone="void">
          <TriangleAlert className="size-3" aria-hidden /> Failed
        </Badge>
      );
    case "GENERATING":
    case "ANCHORING":
      return (
        <Badge tone="pending">
          <Loader2 className="size-3 animate-spin" aria-hidden /> {PIPELINE_STATUS_LABELS[status]}
        </Badge>
      );
    default:
      return (
        <Badge tone="pending">
          <Clock className="size-3" aria-hidden /> {PIPELINE_STATUS_LABELS[status]}
        </Badge>
      );
  }
}

export function DocumentStatusBadge({ status }: { status: DocumentStatus }) {
  return status === "REVOKED" ? (
    <Badge tone="void">
      <ShieldX className="size-3" aria-hidden /> Revoked
    </Badge>
  ) : (
    <Badge tone="ink">Active</Badge>
  );
}

export function BatchStateBadge({ state }: { state: "PROCESSING" | "COMPLETED" | "COMPLETED_WITH_ERRORS" | "EMPTY" }) {
  switch (state) {
    case "PROCESSING":
      return (
        <Badge tone="pending">
          <Loader2 className="size-3 animate-spin" aria-hidden /> Processing
        </Badge>
      );
    case "COMPLETED":
      return (
        <Badge tone="seal">
          <CheckCircle2 className="size-3" aria-hidden /> Complete
        </Badge>
      );
    case "COMPLETED_WITH_ERRORS":
      return (
        <Badge tone="void">
          <TriangleAlert className="size-3" aria-hidden /> Needs attention
        </Badge>
      );
    case "EMPTY":
      return (
        <Badge>
          <CircleDashed className="size-3" aria-hidden /> Empty
        </Badge>
      );
  }
}
