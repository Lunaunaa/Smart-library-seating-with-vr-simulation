import { useEffect, useRef, useState } from "react";
import { apiRequest } from "./api";

let googleScript;
function loadGoogle() {
  if (window.google?.accounts?.id) return Promise.resolve();
  if (!googleScript) googleScript = new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://accounts.google.com/gsi/client";
    script.async = true;
    script.onload = resolve;
    script.onerror = () => { googleScript = null; reject(new Error("Google sign-in could not load.")); };
    document.head.appendChild(script);
  });
  return googleScript;
}

export default function GoogleSignIn({ onCredential }) {
  const button = useRef(null);
  const callback = useRef(onCredential);
  const [message, setMessage] = useState("");
  useEffect(() => { callback.current = onCredential; }, [onCredential]);
  useEffect(() => {
    let active = true;
    apiRequest("/api/auth/google/config").then(async ({ clientId }) => {
      if (!clientId) { if (active) setMessage("Google sign-in is awaiting RVCE OAuth configuration."); return; }
      await loadGoogle();
      if (!active || !button.current) return;
      window.google.accounts.id.initialize({ client_id: clientId, hd: "rvce.edu.in", callback: (response) => callback.current(response.credential) });
      window.google.accounts.id.renderButton(button.current, { theme: "outline", size: "large", text: "signin_with" });
    }).catch((error) => { if (active) setMessage(error.message); });
    return () => { active = false; };
  }, []);
  return <div><div ref={button} />{message && <small className="account-intro" role="status">{message}</small>}</div>;
}
