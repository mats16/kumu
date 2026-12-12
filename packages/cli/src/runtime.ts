export const out = (o: unknown) => console.log(typeof o === "string" ? o : JSON.stringify(o, null, 1));
export const say = (s: string) => process.stdout.write(s + "\n");

export const today = (): string => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
