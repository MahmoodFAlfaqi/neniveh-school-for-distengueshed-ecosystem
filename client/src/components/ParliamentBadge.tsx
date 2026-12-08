import { Landmark } from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/** Gold tag shown next to the names of Student Parliament members */
export function ParliamentBadge({ compact = false, className }: { compact?: boolean; className?: string }) {
  const { t } = useI18n();
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          className={cn(
            "badge-parliament inline-flex items-center gap-1 rounded-full font-semibold leading-none shrink-0",
            compact ? "h-5 w-5 justify-center" : "px-2 py-1 text-[0.7rem]",
            className,
          )}
          aria-label={t("parliament.title")}
          role="img"
          tabIndex={0}
          data-testid="badge-parliament"
        >
          <Landmark className="h-3 w-3" aria-hidden="true" />
          {!compact && <span>{t("parliament.badge")}</span>}
        </span>
      </TooltipTrigger>
      <TooltipContent>{t("parliament.title")}</TooltipContent>
    </Tooltip>
  );
}
