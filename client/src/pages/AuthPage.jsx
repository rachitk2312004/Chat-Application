import { useState } from "react";
import { api, setAuthToken } from "../lib/api";

export default function AuthPage({ onLogin }) {
  const [mode, setMode] = useState("login");
  const [form, setForm] = useState({ username: "", email: "", password: "" });
  const [message, setMessage] = useState("");
  const [verifyForm, setVerifyForm] = useState({ email: "", otp: "" });
  const [forgotStep, setForgotStep] = useState("request");
  const [forgotForm, setForgotForm] = useState({
    email: "",
    otp: "",
    newPassword: ""
  });

  async function submit(e) {
    e.preventDefault();
    setMessage("");
    try {
      if (mode === "register") {
        await api.post("/auth/register", {
          username: form.username,
          email: form.email,
          password: form.password
        });
        setVerifyForm({ email: form.email, otp: "" });
        setMode("verify");
        setMessage("OTP sent. Verify your email to continue.");
        return;
      }

      const { data } = await api.post("/auth/login", {
        email: form.email,
        password: form.password
      });
      setAuthToken(data.token);
      onLogin(data);
    } catch (error) {
      const backendMessage = error.response?.data?.message;
      const backendCode = error.response?.data?.code;
      if (backendCode === "PENDING_VERIFICATION") {
        setVerifyForm({ email: form.email, otp: "" });
        setMode("verify");
      }
      setMessage(backendMessage || "Check your details and try again 🔁");
    }
  }

  async function submitVerify(e) {
    e.preventDefault();
    setMessage("");
    try {
      const { data } = await api.post("/auth/verify-email", {
        email: verifyForm.email,
        otp: verifyForm.otp
      });
      setMessage(data.message || "Email verified. Please login.");
      setMode("login");
      setForm((prev) => ({ ...prev, email: verifyForm.email }));
    } catch (error) {
      setMessage(error.response?.data?.message || "Check your details and try again 🔁");
    }
  }

  async function resendVerificationOtp() {
    setMessage("");
    try {
      const { data } = await api.post("/auth/resend-verification-otp", {
        email: verifyForm.email
      });
      setMessage(data.message || "Verification OTP resent.");
    } catch (error) {
      setMessage(error.response?.data?.message || "Unable to resend OTP right now.");
    }
  }

  async function submitForgotRequest(e) {
    e.preventDefault();
    setMessage("");
    try {
      const { data } = await api.post("/auth/forgot-password/request-otp", {
        email: forgotForm.email
      });
      setMessage(data.message || "OTP sent.");
      setForgotStep("reset");
    } catch (error) {
      setMessage(error.response?.data?.message || "Oops! Something does not look right 👀");
    }
  }

  async function submitForgotReset(e) {
    e.preventDefault();
    setMessage("");
    try {
      const { data } = await api.post("/auth/forgot-password/reset", {
        email: forgotForm.email,
        otp: forgotForm.otp,
        newPassword: forgotForm.newPassword
      });
      setMessage(data.message || "Password reset successful.");
      setMode("login");
      setForgotStep("request");
      setForgotForm({ email: "", otp: "", newPassword: "" });
    } catch (error) {
      setMessage(error.response?.data?.message || "Check your details and try again 🔁");
    }
  }

  return (
    <div className="screen-center">
      <form
        className="card auth-card"
        onSubmit={
          mode === "forgot"
            ? forgotStep === "request"
              ? submitForgotRequest
              : submitForgotReset
            : mode === "verify"
              ? submitVerify
              : submit
        }
      >
        <h1>
          <span className="gradient-title">Zync</span> 💬
        </h1>
        <p className="tagline">Stay in sync. Anytime, anywhere.</p>
        {mode === "register" && (
          <input
            placeholder="Username"
            value={form.username}
            onChange={(e) => setForm({ ...form, username: e.target.value })}
          />
        )}
        {mode === "verify" ? (
          <>
            <input
              type="email"
              placeholder="you@example.com"
              value={verifyForm.email}
              onChange={(e) => setVerifyForm({ ...verifyForm, email: e.target.value })}
            />
            <input
              placeholder="6-digit OTP"
              value={verifyForm.otp}
              onChange={(e) => setVerifyForm({ ...verifyForm, otp: e.target.value })}
            />
            <button type="submit">Verify OTP ✅</button>
            <p className="switch-text">
              Did not get OTP?
              <span onClick={resendVerificationOtp}> Resend OTP</span>
            </p>
            <p className="switch-text">
              Wrong email?
              <span
                onClick={() => {
                  setMode("register");
                  setForm((prev) => ({ ...prev, email: verifyForm.email }));
                }}
              >
                {" "}
                Change email
              </span>
            </p>
            <p className="switch-text">
              Back to login?
              <span onClick={() => setMode("login")}> Login</span>
            </p>
          </>
        ) : mode !== "forgot" ? (
          <>
            <input
              type="email"
              placeholder="you@example.com"
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
            />
            <input
              type="password"
              placeholder="••••••••"
              value={form.password}
              onChange={(e) => setForm({ ...form, password: e.target.value })}
            />
            <button type="submit">{mode === "login" ? "Enter Zync ✨" : "Join Zync ✨"}</button>
            <p className="switch-text">
              {mode === "login" ? "New here?" : "Already have an account?"}
              <span onClick={() => setMode(mode === "login" ? "register" : "login")}>
                {mode === "login" ? " Join Zync ✨" : " Login"}
              </span>
            </p>
            {mode === "login" ? (
              <p className="switch-text">
                Forgot password?
                <span
                  onClick={() => {
                    setMode("forgot");
                    setForgotStep("request");
                    setForgotForm((prev) => ({ ...prev, email: form.email || "" }));
                  }}
                >
                  {" "}
                  Reset with OTP
                </span>
              </p>
            ) : null}
          </>
        ) : (
          <>
            <input
              type="email"
              placeholder="you@example.com"
              value={forgotForm.email}
              onChange={(e) => setForgotForm({ ...forgotForm, email: e.target.value })}
            />
            {forgotStep === "reset" ? (
              <>
                <input
                  placeholder="6-digit OTP"
                  value={forgotForm.otp}
                  onChange={(e) => setForgotForm({ ...forgotForm, otp: e.target.value })}
                />
                <input
                  type="password"
                  placeholder="••••••••"
                  value={forgotForm.newPassword}
                  onChange={(e) => setForgotForm({ ...forgotForm, newPassword: e.target.value })}
                />
              </>
            ) : null}
            <button type="submit">
              {forgotStep === "request" ? "Send OTP" : "Reset Password"}
            </button>
            <p className="switch-text">
              {forgotStep === "request" ? "Already got OTP?" : "Need a new OTP?"}
              <span onClick={() => setForgotStep(forgotStep === "request" ? "reset" : "request")}>
                {forgotStep === "request" ? " Enter OTP" : " Request Again"}
              </span>
            </p>
            <p className="switch-text">
              Back to login?
              <span
                onClick={() => {
                  setMode("login");
                  setForgotStep("request");
                }}
              >
                {" "}
                Login
              </span>
            </p>
          </>
        )}
        {message ? <p className="message">{message}</p> : null}
        <p className="auth-footer">⚡ Fast. Secure. Real-time.</p>
      </form>
    </div>
  );
}
