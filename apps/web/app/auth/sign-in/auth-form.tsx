"use client";

import { FormEvent, useState } from "react";
import { authClient } from "../../../lib/auth/client";

type AuthMode = "sign-in" | "sign-up";

type AuthFormProps = {
  callbackUrl?: string;
  initialEmail?: string;
  initialMode?: AuthMode;
  ownerActivation?: boolean;
  verificationRequired?: boolean;
};

function friendlyError(message: string): string {
  if (/email.*(verif|confirm)|verif.*email|unverified/i.test(message)) return "Підтверди email кодом із листа від Neon Auth. Натисни «Надіслати код» нижче. Якщо листа немає, перевір «Спам».";
  if (/invalid origin/i.test(message)) return "Домен авторизації ще не дозволений. Онови сторінку й повтори спробу.";
  if (/invalid.*password|incorrect.*password|invalid credentials/i.test(message)) return "Неправильний email або пароль.";
  if (/already exists|already registered/i.test(message)) return "Кабінет із цим email уже створений. Перемкнись на «Увійти».";
  if (/password/i.test(message) && /8|short|min/i.test(message)) return "Пароль має містити щонайменше 8 символів.";
  return message || "Не вдалося завершити авторизацію.";
}

export function AuthForm({
  callbackUrl = "/dashboard",
  initialEmail = "",
  initialMode = "sign-in",
  ownerActivation = false,
  verificationRequired = false
}: AuthFormProps) {
  const [mode, setMode] = useState<AuthMode>(initialMode);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const [email, setEmail] = useState(initialEmail);
  const [otpMode, setOtpMode] = useState(verificationRequired);
  const [otp, setOtp] = useState("");
  const [otpPending, setOtpPending] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setMessage("");
    const form = new FormData(event.currentTarget);
    const email = String(form.get("email") ?? "").trim();
    setEmail(email);
    const password = String(form.get("password") ?? "");
    const name = String(form.get("name") ?? "").trim();
    const displayName = name || email.split("@")[0] || "Zvedeno user";

    try {
      const result = mode === "sign-up"
        ? await authClient.signUp.email({ email, password, name: displayName })
        : await authClient.signIn.email({ email, password });

      if (result.error) {
        const errorText = result.error.message || "";
        if (/verif|confirm|unverified/i.test(errorText)) setOtpMode(true);
        setMessage(friendlyError(errorText));
        return;
      }
      window.location.assign(callbackUrl);
    } catch (error) {
      setMessage(friendlyError(error instanceof Error ? error.message : ""));
    } finally {
      setPending(false);
    }
  }

  async function sendVerificationCode() {
    if (!email || !/^\S+@\S+\.\S+$/.test(email)) {
      setMessage("Введи email вище, щоб отримати код підтвердження.");
      return;
    }
    setOtpPending(true);
    setMessage("");
    try {
      const result = await authClient.emailOtp.sendVerificationOtp({ email, type: "email-verification" });
      setMessage(result.error ? friendlyError(result.error.message || "") : "Код надіслано. Перевір пошту та введи його нижче.");
    } catch {
      setMessage("Не вдалося надіслати код. Повтори спробу.");
    } finally {
      setOtpPending(false);
    }
  }

  async function verifyCode() {
    if (!email || !otp.trim()) return;
    setOtpPending(true);
    setMessage("");
    try {
      const result = await authClient.emailOtp.verifyEmail({ email, otp: otp.trim() });
      if (result.error) {
        setMessage(friendlyError(result.error.message || "") || "Невірний або прострочений код.");
        return;
      }
      setOtpMode(false);
      setOtp("");
      setMode("sign-in");
      setMessage("Email підтверджено. Тепер увійди зі своїм паролем.");
    } catch {
      setMessage("Не вдалося підтвердити код. Перевір його та спробуй ще раз.");
    } finally {
      setOtpPending(false);
    }
  }

  return (
    <div className="authCard aiGlass">
      <div className="authTabs" role="tablist" aria-label="Режим авторизації">
        <button className={mode === "sign-in" ? "isActive" : ""} type="button" onClick={() => { setMode("sign-in"); setMessage(""); }}>
          Увійти
        </button>
        <button className={mode === "sign-up" ? "isActive" : ""} type="button" onClick={() => { setMode("sign-up"); setMessage(""); }}>
          {ownerActivation ? "Активувати owner" : "Є запрошення"}
        </button>
      </div>

      {!ownerActivation && mode === "sign-up" && (
        <div className="authActivationHint">
          Реєстрація закрита. Пароль можна створити тільки для email, який власник уже додав у «Користувачі».
        </div>
      )}

      {ownerActivation && mode === "sign-up" && (
        <div className="authActivationHint">
          Акаунт ще не має пароля. Придумай його зараз — готового або «стандартного» пароля не існує.
        </div>
      )}

      <form className="authForm" onSubmit={submit}>
        {mode === "sign-up" && (
          <label className="fieldLabel">Імʼя<input name="name" autoComplete="name" placeholder="Олег" defaultValue={ownerActivation ? "Oleh" : ""} /></label>
        )}
        <label className="fieldLabel">
          Email
          <input name="email" type="email" autoComplete="email" required placeholder="name@company.com" value={email} onChange={(event) => setEmail(event.target.value)} />
        </label>
        <label className="fieldLabel">
          {mode === "sign-up" ? "Створи пароль" : "Пароль"}
          <input name="password" type="password" autoComplete={mode === "sign-up" ? "new-password" : "current-password"} minLength={8} required placeholder="Мінімум 8 символів" />
        </label>
        {message && <div className={/підтверджено|надіслано/i.test(message) ? "successNotice" : "errorNotice"} role="status">{message}</div>}
        {(mode === "sign-in" || otpMode) && (
          <section className="authOtpPanel" aria-label="Підтвердження пошти">
            <strong>Підтвердження email</strong>
            <p>Код уже прийшов? Встав його нижче. Повторно надсилати не потрібно.</p>
            <label className="fieldLabel">
              Код із листа
              <input
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                name="emailOtp"
                placeholder="Введи код підтвердження"
                value={otp}
                onChange={(event) => setOtp(event.target.value.trim())}
              />
            </label>
            <button className="primaryButton aiPrimary authOtpSubmit" type="button" onClick={verifyCode} disabled={otpPending || !otp.trim()}>
              {otpPending ? "Перевірка…" : "Підтвердити код"}
            </button>
            <button className="authOtpResend" type="button" onClick={sendVerificationCode} disabled={otpPending}>
              Не отримав код? Надіслати новий
            </button>
          </section>
        )}
        <button className="primaryButton aiPrimary authSubmit" type="submit" disabled={pending}>
          {pending ? "Зачекай…" : mode === "sign-up" ? "Створити й увійти" : "Увійти"}
        </button>
      </form>

      <p className="authFootnote">
        Після входу відкриється кабінет проєктів. Доступ отримують лише email, які вже додані до workspace.
      </p>
    </div>
  );
}
