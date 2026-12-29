import GuidedWalk from "./GuidedWalk";
import { useEffect, useState } from "react";
import { apiRequest } from "./api";
import "./AccountPages.css";

export default function NavigationStartPage({ bookingId, onUnity, onBack }) {
  const [walk, setWalk] = useState(null);
  const [data, setData] = useState(null);
  const [start, setStart] = useState("entrance");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    apiRequest(`/api/navigation/bookings/${encodeURIComponent(bookingId)}?listStarts=1`)
      .then((result) => { if (active) setData(result); })
      .catch((failure) => { if (active) setError(failure.message); });
    return () => { active = false; };
  }, [bookingId]);

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const route = await apiRequest(`/api/navigation/bookings/${encodeURIComponent(bookingId)}?start=${encodeURIComponent(start)}`);
      const snapshot = await apiRequest(`/api/floors/${route.floorNumber}/layout`);
      if (String(snapshot.layoutVersion) !== String(route.layoutVersion))
        throw new Error("The floor layout changed. Please start again for a new route.");
      setWalk({ route, snapshot });
    }
    catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }

  if (walk) return <GuidedWalk {...walk} onBack={onBack} onChange={() => setWalk(null)} onUnity={() => onUnity(start)} />;

  return <main className="account-page">
    <section className="account-card">
      <p className="eyebrow">SeatSpace navigation</p>
      <h1>Choose your starting point</h1>
      <p>Choose the mapped point where you are starting. Indoor position is not detected automatically. Some points may not have a clear route to your seat.</p>
      {!data && !error && <p role="status">Loading mapped starting points…</p>}
      {error && <p className="account-error" role="alert">{error}</p>}
      {data && <form className="account-form" onSubmit={submit}>
        <label htmlFor="navigation-start">Floor {data.floorNumber} starting point</label>
        <select id="navigation-start" value={start} onChange={(event) => setStart(event.target.value)}>
          {data.starts.map((point) => <option key={point.id} value={point.id}>{point.label}</option>)}
        </select>
        <button className="account-primary" type="submit" disabled={busy || !data.starts.length}>{busy ? "Checking route…" : "Start automatic walk"}</button>
      </form>}
      <button className="account-secondary" type="button" onClick={onBack}>Back to bookings</button>
    </section>
  </main>;
}
