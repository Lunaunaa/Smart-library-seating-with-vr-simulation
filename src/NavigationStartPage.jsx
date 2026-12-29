import { useEffect, useState } from "react";
import { apiRequest } from "./api";
import "./AccountPages.css";

export default function NavigationStartPage({ bookingId, onStart, onBack }) {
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
    try { await onStart(start); }
    catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }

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
        <button className="account-primary" type="submit" disabled={busy || !data.starts.length}>{busy ? "Checking route…" : "Open virtual navigation"}</button>
      </form>}
      <button className="account-secondary" type="button" onClick={onBack}>Back to bookings</button>
    </section>
  </main>;
}
