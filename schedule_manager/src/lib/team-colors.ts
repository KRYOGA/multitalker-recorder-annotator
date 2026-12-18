export const TEAM_COLOR_KEYS = [
  "indigo",
  "emerald",
  "amber",
  "rose",
  "sky",
  "violet",
] as const;

export type TeamColorKey = (typeof TEAM_COLOR_KEYS)[number];

export interface TeamColorStyle {
  label: string;
  badge: string;
  dot: string;
  border: string;
  swatch: string;
}

export const TEAM_COLORS: Record<TeamColorKey, TeamColorStyle> = {
  indigo: {
    label: "インディゴ",
    badge: "bg-indigo-50 text-indigo-700 border-indigo-200",
    dot: "bg-indigo-600",
    border: "border-t-4 border-t-indigo-500",
    swatch: "bg-indigo-500",
  },
  emerald: {
    label: "エメラルド",
    badge: "bg-emerald-50 text-emerald-700 border-emerald-200",
    dot: "bg-emerald-600",
    border: "border-t-4 border-t-emerald-500",
    swatch: "bg-emerald-500",
  },
  amber: {
    label: "アンバー",
    badge: "bg-amber-50 text-amber-800 border-amber-200",
    dot: "bg-amber-500",
    border: "border-t-4 border-t-amber-500",
    swatch: "bg-amber-500",
  },
  rose: {
    label: "ローズ",
    badge: "bg-rose-50 text-rose-700 border-rose-200",
    dot: "bg-rose-500",
    border: "border-t-4 border-t-rose-500",
    swatch: "bg-rose-500",
  },
  sky: {
    label: "スカイ",
    badge: "bg-sky-50 text-sky-700 border-sky-200",
    dot: "bg-sky-500",
    border: "border-t-4 border-t-sky-500",
    swatch: "bg-sky-500",
  },
  violet: {
    label: "バイオレット",
    badge: "bg-violet-50 text-violet-700 border-violet-200",
    dot: "bg-violet-600",
    border: "border-t-4 border-t-violet-500",
    swatch: "bg-violet-500",
  },
};

export function getTeamColorClasses(color?: string | null): TeamColorStyle {
  if (color && color in TEAM_COLORS) {
    return TEAM_COLORS[color as TeamColorKey];
  }
  return TEAM_COLORS.indigo;
}
