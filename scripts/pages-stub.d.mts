import type { Server } from "node:http";

export const GITHUB_DEFAULT_404: string;
export function resolvePages(root: string, repo: string, urlPath: string): { status: number; headers: Record<string, string>; body: Buffer };
export function pagesServer(root: string, repo: string): Server;
