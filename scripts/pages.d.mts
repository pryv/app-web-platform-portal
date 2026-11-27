export interface CspAllowances {
  inlineScript: boolean;
  inlineStyle: boolean;
  dataImages: boolean;
  dataFonts: boolean;
}
export function pageFile(route: string): string;
export function rootPrefix(route: string): string;
export function rewriteForRoute(html: string, route: string): string;
export function cspProblems(html: string, allowed?: CspAllowances): string[];
export function cssProblems(css: string, allowed?: CspAllowances): string[];
export function jsProblems(js: string, allowed?: CspAllowances): string[];
export const NOT_FOUND_HTML: string;
