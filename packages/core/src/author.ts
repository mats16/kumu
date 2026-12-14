export const AUTHOR_FIELDS = ["name", "role", "company"] as const;
export type Author = Partial<Record<typeof AUTHOR_FIELDS[number], string>>;
