"use server";

import { AuthError } from "next-auth";
import { signIn } from "@/auth";
import { safeLoginReturn } from "@/lib/auth/login-return";

export type LoginState = { error: string | null; redirectTo?: string };

export async function authenticate(
  _prevState: LoginState,
  formData: FormData,
): Promise<LoginState> {
  const destination = safeLoginReturn(formData.get("callbackUrl"));
  try {
    await signIn("credentials", {
      password: formData.get("password"),
      redirectTo: destination,
      redirect: false,
    });
  } catch (error) {
    if (error instanceof AuthError) {
      return { error: "密码不正确" };
    }
    throw error;
  }
  return { error: null, redirectTo: destination };
}
