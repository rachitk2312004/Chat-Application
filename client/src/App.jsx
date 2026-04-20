import { useEffect, useState } from "react";
import AuthPage from "./pages/AuthPage";
import ChatPage from "./pages/ChatPage";
import { setAuthToken } from "./lib/api";

export default function App() {
  const [auth, setAuth] = useState(() => {
    const stored = localStorage.getItem("chat_auth");
    return stored ? JSON.parse(stored) : null;
  });

  useEffect(() => {
    setAuthToken(auth?.token || null);
  }, [auth]);

  function handleLogin(data) {
    localStorage.setItem("chat_auth", JSON.stringify(data));
    setAuth(data);
  }

  function handleLogout() {
    localStorage.removeItem("chat_auth");
    setAuthToken(null);
    setAuth(null);
  }

  if (!auth) {
    return <AuthPage onLogin={handleLogin} />;
  }

  return <ChatPage user={auth.user} token={auth.token} onLogout={handleLogout} />;
}
