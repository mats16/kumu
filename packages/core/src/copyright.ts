export function defaultCopyright(company = ""): string {
  return company.trim() ? `© 2026 ${company.trim()} All rights reserved.` : "";
}
