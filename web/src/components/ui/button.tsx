import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

type Variant = "primary" | "secondary" | "ghost" | "danger" | "seal";
type Size = "sm" | "md" | "icon";

const variants: Record<Variant, string> = {
  primary: "bg-ink-800 text-white hover:bg-ink-700 active:bg-ink-900 disabled:bg-ink-300",
  secondary: "bg-white text-ink-800 border border-line-strong hover:bg-ink-50 hover:border-ink-300 disabled:text-faint",
  ghost: "text-ink-800 hover:bg-ink-50 disabled:text-faint",
  danger: "bg-void-600 text-white hover:bg-void-700 disabled:opacity-60",
  seal: "bg-seal-600 text-white hover:bg-seal-700 disabled:opacity-60",
};

const sizes: Record<Size, string> = {
  sm: "h-8 px-3 text-[0.8125rem] gap-1.5",
  md: "h-9.5 px-4 text-sm gap-2",
  icon: "h-8 w-8 justify-center",
};

export function buttonClasses({ variant = "primary", size = "md", className }: { variant?: Variant; size?: Size; className?: string } = {}) {
  return cn(
    "inline-flex shrink-0 items-center justify-center rounded-md font-medium whitespace-nowrap transition-colors disabled:cursor-not-allowed",
    variants[variant],
    sizes[size],
    className,
  );
}

export type ButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: Variant;
  size?: Size;
  loading?: boolean;
};

export function Button({ variant, size, loading, className, children, disabled, type = "button", ...props }: ButtonProps) {
  return (
    <button type={type} className={buttonClasses({ variant, size, className })} disabled={disabled || loading} {...props}>
      {loading ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
      {children}
    </button>
  );
}
