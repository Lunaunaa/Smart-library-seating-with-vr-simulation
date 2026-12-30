import { useEffect, useRef, useState } from "react";
import { apiRequest } from "./api";
import "./UnityLibraryPage.css";

const PLAYER_URL = "/unity-player.html";
const LOADER_URL = "/unity/Build/unity.loader.js";
const PLAYER_TIMEOUT_MS = 180_000;

export default function UnityLibraryPage({ user, bookingId, navigationStart = "entrance", onHome, onOpenMap, onOpenBookings, onProfile, onLogout, onSignIn }) {
  const [playerState, setPlayerState] = useState("checking");
  const [playerMessage, setPlayerMessage] = useState("Checking the Unity WebGL build…");
  const [frameKey, setFrameKey] = useState(0);
  const timeoutRef = useRef(null);
  const [layoutNotice, setLayoutNotice] = useState("");

  useEffect(() => {
    let active = true;
    let checking = false;
    let versions = null;
    async function checkLayouts() {
      if (checking || document.visibilityState !== "visible") return;
      checking = true;
      try {
        const results = await Promise.all([3, 4].map((floor) => apiRequest(`/api/floors/${floor}/layout/version`)));
        if (!active) return;
        const next = results.map((result) => String(result.layoutVersion)).join(",");
        if (versions !== null && next !== versions) {
          setLayoutNotice("The library layout changed. The virtual library has reloaded with the latest layout.");
          setPlayerState("checking");
          setPlayerMessage("Refreshing the virtual library layout…");
          setFrameKey((value) => value + 1);
        }
        versions = next;
      } catch { /* Retry when the connection returns. */ }
      finally { checking = false; }
    }
    checkLayouts();
    const timer = window.setInterval(checkLayouts, 20_000);
    window.addEventListener("focus", checkLayouts);
    window.addEventListener("online", checkLayouts);
    document.addEventListener("visibilitychange", checkLayouts);
    return () => { active = false; window.clearInterval(timer); window.removeEventListener("focus", checkLayouts); window.removeEventListener("online", checkLayouts); document.removeEventListener("visibilitychange", checkLayouts); };
  }, []);

  useEffect(() => {
    let active = true;
    const fail = (message) => {
      if (!active) return;
      clearTimeout(timeoutRef.current);
      setPlayerState("failed");
      setPlayerMessage(message);
    };
    const onMessage = (event) => {
      if (event.origin !== window.location.origin || event.data?.source !== "seatspace-unity") return;
      if (event.data.type === "ready") {
        clearTimeout(timeoutRef.current);
        setPlayerState("ready");
        setPlayerMessage("Unity player ready.");
      } else if (event.data.type === "error") {
        fail(event.data.message || "The Unity player could not start.");
      } else if (event.data.type === "progress") {
        setPlayerState("loading");
        setPlayerMessage(`Loading the virtual library… ${Math.round((event.data.value || 0) * 100)}%`);
      }
    };

    window.addEventListener("message", onMessage);
    fetch(LOADER_URL, { method: "HEAD", credentials: "same-origin", cache: "no-store" })
      .then((response) => {
        if (!response.ok) throw new Error(`Unity loader returned HTTP ${response.status}.`);
        if (!active) return;
        setPlayerState("loading");
        setPlayerMessage("Loading the virtual library…");
        timeoutRef.current = window.setTimeout(() => {
          fail("The Unity player did not finish loading. Check WebGL support and the server's Brotli/MIME configuration, then retry.");
        }, PLAYER_TIMEOUT_MS);
      })
      .catch((error) => fail(error.message || "The Unity WebGL build is unavailable."));

    return () => {
      active = false;
      clearTimeout(timeoutRef.current);
      window.removeEventListener("message", onMessage);
    };
  }, [frameKey]);

  const retryPlayer = () => {
    clearTimeout(timeoutRef.current);
    setPlayerState("checking");
    setPlayerMessage("Checking the Unity WebGL build…");
    setFrameKey((value) => value + 1);
  };
  const showFrame = playerState !== "failed";

  return (
    <main className="unity-page">
      <header className="unity-page-header">
        <button className="unity-brand" onClick={onHome}>SeatSpace</button>
        <div className="unity-page-actions">
          <button onClick={onOpenMap}>Seating plan</button>
          {user ? <>
            <button onClick={onOpenBookings}>My Bookings</button>
            <button onClick={onProfile}>Profile</button>
            <button onClick={onLogout}>Sign out</button>
          </> : <button onClick={onSignIn}>Student sign in</button>}
        </div>
      </header>

      <section className="unity-page-intro">
        <p className="tagline">RVCE LIBRARY · THIRD & FOURTH FLOORS</p>
        <h1>Virtual Library</h1>
        <p>Click inside the library first. Hold ↑ / ↓ or W / S to walk forward or backward. Use ← / → or A / D to step sideways. Hold Q to turn left or E to turn right. Combine either with ↑ to walk around a corner.</p>
        <p><strong>Look around</strong> · Hold the right mouse button and drag left, right, up or down. On touchscreens, swipe on the look pad and hold the arrows to walk. Hold ↶ or ↷ to turn. Release to stop. Click or tap a chair to select it. Turn off Keyboard shortcuts before typing in Unity.</p>
      </section>
      {layoutNotice && <p role="status">{layoutNotice}</p>}

      {showFrame ? <section className="unity-player-shell" aria-busy={playerState !== "ready"}>
        <iframe
          key={frameKey}
          className="unity-player-frame"
          title="SeatSpace virtual library"
          src={bookingId ? `${PLAYER_URL}?bookingId=${encodeURIComponent(bookingId)}&start=${encodeURIComponent(navigationStart)}` : PLAYER_URL}
          allow="fullscreen; gamepad"
          onError={() => {
            setPlayerState("failed");
            setPlayerMessage("The Unity player frame could not be loaded.");
          }}
        />
        {playerState !== "ready" && <div className="unity-player-status" role="status">
          <div className="unity-spinner" aria-hidden="true" />
          <p>{playerMessage}</p>
        </div>}
      </section> : <section className="unity-build-message" role="alert">
        <h2>The Unity player could not load</h2>
        <p>{playerMessage}</p>
        <div className="unity-fallback-actions">
          <button className="unity-primary" onClick={retryPlayer}>Retry Unity</button>
          <button onClick={onOpenMap}>Open seating plan</button>
        </div>
      </section>}
    </main>
  );
}
