export type AuthFetch = (url: string, init?: RequestInit) => Promise<Response>

export interface SheetsWrite {
  spreadsheetId: string
  sheet: string
  keyColumn: string
  key: string | number | boolean
  column: string
  value: boolean
}

export const SHEETS_API: string
export const SHEETS_SCOPE: string
export class SheetsError extends Error {
  status: number
  constructor(message: string, status?: number)
}
export function validSpreadsheetId(id: unknown): boolean
export function sheetRange(title: string): string
export function columnLetter(n: number): string
export function readMeta(authFetch: AuthFetch, spreadsheetId: string): Promise<unknown>
export function readGrid(authFetch: AuthFetch, spreadsheetId: string, range: string): Promise<unknown>
export function writeCell(authFetch: AuthFetch, req: SheetsWrite): Promise<{ cell: string }>
export function parseServiceAccount(json: unknown): { email: string; privateKey: string; tokenUri: string }
export function serviceAccountFetch(json: unknown, opts?: { scope?: string; fetch?: typeof fetch; now?: () => number }): AuthFetch & { email: string }
