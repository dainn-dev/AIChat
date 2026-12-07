import "server-only";
import { redirect } from "next/navigation";
import { cache } from "react";
import { api, ApiError, type Me } from "./api";
import { accessToken } from "./session";

/**
 * The signed-in user (Data Access Layer). Redirects to /login without a
 * valid session; the proxy has already refreshed an expiring access token.
 * Deduplicated per request.
 */
export const getMe = cache(async (): Promise<Me> => {
  const token = await accessToken();
  if (!token) redirect("/login");
  try {
    return await api<Me>("/me", { token });
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) redirect("/login");
    throw err;
  }
});

/** The access token for an authenticated Server Action; redirects otherwise. */
export async function requireToken(): Promise<string> {
  const token = await accessToken();
  if (!token) redirect("/login");
  return token;
}
