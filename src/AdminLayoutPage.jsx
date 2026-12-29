import { useRef, useCallback, useEffect, useMemo, useState } from "react";
import { apiRequest } from "./api";
import "./AdminLayoutPage.css";
import AdminAssistant from "./AdminAssistant";

const labelKey = label => label.trim().replace(/\s*\(\d+\)$/, "").toLowerCase();

function activeSeatCount(table) {
  return table.seats.filter((seat) => seat.isActive).length;
}

function suggestSeats(table, count) {
  const [x, z] = table.position;
  const [halfW, halfD] = table.dimensions;
  return Array.from({ length: count }, (_, index) => {
    const eachSide = Math.ceil(count / 2);
    const slot = index % eachSide;
    const offsetX = -halfW + ((slot + 1) * (2 * halfW)) / (eachSide + 1);
    const isFarSide = index >= eachSide;
    return {
      number: index + 1,
      position: { x: x + offsetX, z: z + (isFarSide ? -halfD - 0.3 : halfD + 0.3), rotation: isFarSide ? Math.PI : 0 },
    };
  });
}

function planBounds(layout) {
  const zones = layout?.zones ?? [];
  if (!zones.length) return { minX: -12, minZ: -10, width: 24, height: 20 };
  const minX = Math.min(...zones.map((zone) => zone.x - zone.w / 2));
  const maxX = Math.max(...zones.map((zone) => zone.x + zone.w / 2));
  const minZ = Math.min(...zones.map((zone) => zone.z - zone.d / 2));
  const maxZ = Math.max(...zones.map((zone) => zone.z + zone.d / 2));
  return { minX, minZ, width: maxX - minX, height: maxZ - minZ };
}

export default function AdminLayoutPage({ onHome }) {
  const [floorNumber, setFloorNumber] = useState(3);
  const [snapshot, setSnapshot] = useState(null);
  const [selectedTableId, setSelectedTableId] = useState("");
  const [selectedSeatId, setSelectedSeatId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [tableForm, setTableForm] = useState(null);
  const [seatForm, setSeatForm] = useState(null);
  const [destinationSnapshot, setDestinationSnapshot] = useState(null);
  const [auditEvents, setAuditEvents] = useState(null);
  const [newTable, setNewTable] = useState({ label: "", seatCount: 4, x: 0, z: 0, width: 1.2, depth: 0.8, outdoor: false });
  const [paletteKind, setPaletteKind] = useState(null);
  const plan = useRef(null);
  const origin = useRef(null);
  const [ghost,setGhost] = useState(null);
  function clearGhost(){ origin.current=null; setGhost(null); }
  const drag = useRef(null);
  const popup = useRef(null);
  const [dragging, setDragging] = useState(false);

  const loadFloor = useCallback(async (number = floorNumber, silent = false) => {
    if (!silent) setError("");
    try {
      const next = await apiRequest(`/api/admin/layout/floors/${number}`);
      setSnapshot((current) => current?.floorNumber === number && current.layoutVersion === next.layoutVersion ? current : next);
      setSelectedTableId((current) => next.tables.some((table) => table.id === current) ? current : "");
      setSelectedSeatId((current) => next.tables.some((table) => table.seats.some((seat) => seat.id === current)) ? current : "");
      if (!popup.current?.open) setError("");
      return next;
    } catch (requestError) {
      setError(requestError.message);
      throw requestError;
    }
  }, [floorNumber]);

  useEffect(() => {
    loadFloor(floorNumber, true).catch(() => {});
    const timer = window.setInterval(() => loadFloor(floorNumber, true).catch(() => {}), 15_000);
    const onFocus = () => loadFloor(floorNumber, true).catch(() => {});
    window.addEventListener("focus", onFocus);
    return () => { window.clearInterval(timer); window.removeEventListener("focus", onFocus); };
  }, [floorNumber, loadFloor]);

  const destinationFloor = seatForm?.destinationFloor;
  useEffect(() => {
    let active = true;
    setDestinationSnapshot(null);
    if (destinationFloor && destinationFloor !== floorNumber) {
      apiRequest(`/api/admin/layout/floors/${destinationFloor}`)
        .then((next) => { if (active) setDestinationSnapshot(next); })
        .catch((failure) => { if (active) setError(failure.message); });
    }
    return () => { active = false; };
  }, [destinationFloor, floorNumber]);

  const bounds = useMemo(() => planBounds(snapshot?.layout), [snapshot]);
  const selectedTable = snapshot?.tables.find((table) => table.id === selectedTableId) ?? null;
  const selectedSeat = snapshot?.tables.flatMap((table) => table.seats.map((seat) => ({ ...seat, table }))).find((seat) => seat.id === selectedSeatId) ?? null;

  function selectFloor(number) {
    setFloorNumber(number);
    setSnapshot(null);
    setSelectedTableId("");
    setSelectedSeatId("");
    setTableForm(null);
    setSeatForm(null);
  }

  async function runAction(action, successText) {
    setBusy(true); setError(""); setNotice("");
    try {
      const result = await action();
      setNotice(successText);
      await loadFloor(floorNumber, true);
      popup.current?.close();
      setTableForm(null); setSeatForm(null);
      return result;
    } catch (actionError) {
      setError(actionError.message);
      if (actionError.code === "LAYOUT_VERSION_CONFLICT") await loadFloor(floorNumber, true).catch(() => {});
      return null;
    } finally { setBusy(false); }
  }

  async function saveTable(event) {
    event.preventDefault();
    if (!selectedTable || !tableForm) return;
    const target = Number(tableForm.targetFloorNumber);
    if (target !== floorNumber && !window.confirm(`Move ${selectedTable.label} and all its seats from Floor ${floorNumber} to Floor ${target}? Existing current or upcoming bookings will block this move.`)) return;
    const expectedVersions = { [String(floorNumber)]: Number(snapshot.layoutVersion) };
    if (target !== floorNumber) {
      const targetSnapshot = await apiRequest(`/api/admin/layout/floors/${target}`);
      expectedVersions[String(target)] = Number(targetSnapshot.layoutVersion);
    }
    const result = await runAction(() => apiRequest(`/api/admin/layout/tables/${encodeURIComponent(selectedTable.id)}`, {
      method: "PATCH",
      body: JSON.stringify({ label: tableForm.label, position: [Number(tableForm.x), Number(tableForm.z)],
        dimensions: [Number(tableForm.width), Number(tableForm.depth)], rotation: Number(tableForm.rotation), outdoor: tableForm.outdoor,
        targetFloorNumber: target, confirmed: target !== floorNumber, expectedVersions }),
    }), target === floorNumber ? "Table changes saved." : "Table moved. Both floor versions were updated.");
    if (result && target !== floorNumber) { selectFloor(target); setSelectedTableId(selectedTable.id); }
  }

  async function addTable(event) {
    event.preventDefault();
    if (!snapshot) return;
    if (snapshot.tables.some(t => labelKey(t.label) === labelKey(newTable.label))) {
      setError("A table with this label already exists on this floor. Choose another label.");
      return;
    }
    const seatCount = Number(newTable.seatCount);
    const halfDimensions = [Number(newTable.width), Number(newTable.depth)];
    const draft = { position: [Number(newTable.x), Number(newTable.z)], dimensions: halfDimensions };
    const seats = suggestSeats(draft, seatCount);
    const fits = (x,z,w=0,d=0) => snapshot.layout.zones.some(zone =>
      Math.abs(x-zone.x)+w <= zone.w/2 && Math.abs(z-zone.z)+d <= zone.d/2);
    if(!fits(...draft.position,...halfDimensions)) return setError("Table crosses a floor zone boundary. Reduce its size or drop it farther inside.");
    if(seats.some(({position:p})=>!fits(p.x,p.z))) return setError("A chair falls outside the floor. Move the table farther inside.");
    await runAction(() => apiRequest(`/api/admin/layout/floors/${floorNumber}/tables`, {
      method: "POST",
      body: JSON.stringify({ label: newTable.label, seatCount, position: draft.position, dimensions: halfDimensions,
        outdoor: newTable.outdoor, seats, expectedVersions: { [String(floorNumber)]: Number(snapshot.layoutVersion) } }),
    }), "Table added. Review its suggested chair positions on the floor plan.");
  }

  async function addSeat(event) {
    event.preventDefault();
    if (!selectedTable || !seatForm || !snapshot) return;
    const first=Number(seatForm.number);
    const last=first+Number(seatForm.count||1)-1;
    if(last>100) return setError("Seat numbers cannot exceed 100.");
    const used=selectedTable.seats.find(s=>s.number>=first && s.number<=last);
    if(used) return setError("Seat S"+used.number+" already exists at this table. Choose a free number.");
    const angle = Number(selectedTable.rotation || 0);
    const seats = Array.from({ length: Number(seatForm.count || 1) }, (_, index) => ({ number: Number(seatForm.number) + index,
      position: { x: Number(seatForm.x) + index * 0.55 * Math.cos(angle),
        z: Number(seatForm.z) - index * 0.55 * Math.sin(angle), rotation: Number(seatForm.rotation) } }));
    const result = await runAction(() => apiRequest(`/api/admin/layout/tables/${encodeURIComponent(selectedTable.id)}/seats`, {
      method: "POST", body: JSON.stringify({ seats,
        expectedVersions: { [String(floorNumber)]: Number(snapshot.layoutVersion) } }),
    }), "Seats added. Review their positions on the map.");
    if (result) setSeatForm(null);
  }

  async function saveSeat(event) {
    event.preventDefault();
    if (!selectedSeat || !seatForm || !snapshot) return;
    const targetFloor = seatForm.destinationFloor || floorNumber;
    const targetSnapshot = targetFloor === floorNumber ? snapshot : destinationSnapshot;
    const destination = targetSnapshot?.tables.find((table) => table.id === seatForm.tableId && table.isActive);
    if (!destination) return setError("Choose an active destination table.");
    if (destination.id !== selectedSeat.table.id && !window.confirm(`Move ${selectedSeat.id} to ${destination.label} on floor ${targetFloor}? Its ID and history will remain unchanged.`)) return;
    const expectedVersions = { [String(floorNumber)]: Number(snapshot.layoutVersion), [String(targetFloor)]: Number(targetSnapshot.layoutVersion) };
    const result = await runAction(() => apiRequest(`/api/admin/layout/seats/${encodeURIComponent(selectedSeat.id)}`, {
      method: "PATCH", body: JSON.stringify({ tableId: destination.id, number: Number(seatForm.number), confirmed: destination.id !== selectedSeat.table.id,
        position: { x: Number(seatForm.x), z: Number(seatForm.z), rotation: Number(seatForm.rotation) },
        expectedVersions }),
    }), "Seat changes saved.");
    if (result) {
      if (targetFloor !== floorNumber) { selectFloor(targetFloor); setSelectedTableId(destination.id); }
      setSelectedSeatId(selectedSeat.id);
    }
  }

  async function deactivateSeat() {
    if (!selectedSeat || !window.confirm(`Deactivate ${selectedSeat.id}? The seat record and booking history will be retained. Current or upcoming confirmed bookings block this action.`)) return;
    await runAction(() => apiRequest(`/api/admin/layout/seats/${encodeURIComponent(selectedSeat.id)}/deactivate`, {
      method: "POST", body: JSON.stringify({ confirmed: true, expectedVersions: { [String(floorNumber)]: Number(snapshot.layoutVersion) } }),
    }), "Seat deactivated; its record and history were retained.");
  }

  async function deactivateTable() {
    if (!selectedTable || !window.confirm(`Deactivate ${selectedTable.label} and its seats? Records and history will be retained. Current or upcoming confirmed bookings block this action.`)) return;
    await runAction(() => apiRequest(`/api/admin/layout/tables/${encodeURIComponent(selectedTable.id)}/deactivate`, {
      method: "POST", body: JSON.stringify({ confirmed: true, expectedVersions: { [String(floorNumber)]: Number(snapshot.layoutVersion) } }),
    }), "Table and seats deactivated; records and history were retained.");
  }

  function selectTable(table) {
    setSelectedTableId(table.id); setSelectedSeatId(""); setSeatForm(null);
    setTableForm({ label: table.label, x: table.position[0], z: table.position[1], width: table.dimensions[0], depth: table.dimensions[1], rotation: table.rotation || 0, outdoor: table.outdoor, targetFloorNumber: floorNumber });
  }

  function selectSeat(seat, table) {
    setSelectedTableId(table.id); setSelectedSeatId(seat.id); setTableForm(null);
    setSeatForm({ tableId: table.id, destinationFloor: floorNumber, number: seat.number, x: seat.position.x, z: seat.position.z, rotation: seat.position.rotation });
  }

  function planPoint(event) {
    const svg = plan.current;
    const point = svg.createSVGPoint();
    point.x = event.clientX; point.y = event.clientY;
    const mapped = point.matrixTransform(svg.getScreenCTM().inverse());
    return [mapped.x, mapped.y];
  }
  function beginDrag(event, table, seat) {
    if (paletteKind) { event.stopPropagation(); placeItem(event,paletteKind); return; }
    if (busy || !table.isActive || (seat && !seat.isActive) || event.button !== 0) return;
    event.stopPropagation();
    event.preventDefault();
    seat ? selectSeat(seat, table) : selectTable(table);
    const [x,z] = planPoint(event);
    const position = seat ? [seat.position.x,seat.position.z] : table.position;
    drag.current = {seat, table, dx:position[0]-x, dz:position[1]-z};
    event.currentTarget.setPointerCapture(event.pointerId);
    setDragging(true);
  }
  function moveDrag(event) {
    if (!drag.current) return;
    event.stopPropagation();
    const [x,z] = planPoint(event);
    const d = drag.current;
    const update = form => ({...form,x:x+d.dx,z:z+d.dz});
    d.seat ? setSeatForm(update) : setTableForm(update);
  }
  function finishDrag(event) {
    event.stopPropagation();
    if (!drag.current) return;
    drag.current = null;
    setDragging(false);
    event.currentTarget.releasePointerCapture(event.pointerId);
    popup.current.showModal();
  }
  function cancelEdit() {
    if (busy) return;
    setError(""); popup.current.close();
    setTableForm(null); setSeatForm(null); setSelectedTableId(""); setSelectedSeatId("");
  }
  const dragTable = (event, table) => beginDrag(event,table);
  const dragSeat = (event, seat, table) => beginDrag(event,table,seat);
  const moveTable = moveDrag;
  const moveSeat = moveDrag;

  function placeItem(event, kind) {
    if (!kind || busy || !snapshot) return;
    event.preventDefault();
    const [x,z] = planPoint(event);
    if (x < bounds.minX || x > bounds.minX+bounds.width || z < bounds.minZ || z > bounds.minZ+bounds.height) return setError("Drop the item inside the floor plan.");
    setSelectedSeatId(""); setTableForm(null);
    if (kind === "table") {
      setSelectedTableId(""); setSeatForm(null);
      setNewTable({label:"",x,z,width:0.6,depth:0.5,outdoor:false,seatCount:4});
    } else {
      const active = snapshot.tables.filter(t => t.isActive);
      if (!active.length) { setError("Add a table before adding a chair."); return; }
      const table = active.reduce((a,b) => Math.hypot(a.position[0]-x,a.position[1]-z) < Math.hypot(b.position[0]-x,b.position[1]-z) ? a : b);
      setSelectedTableId(table.id);
      setSeatForm({number:Math.max(0,...table.seats.map(s=>s.number))+1,x,z,rotation:0,count:1});
    }
    setPaletteKind(null); setError(""); popup.current.showModal();
  }

  function changeDestinationTable(tableId) {
    const targetSnapshot = (seatForm.destinationFloor || floorNumber) === floorNumber ? snapshot : destinationSnapshot;
    const target = targetSnapshot?.tables.find((table) => table.id === tableId);
    if (!target || !selectedSeat) return;
    const [sourceX, sourceZ] = selectedSeat.table.position;
    setSeatForm({ ...seatForm, tableId, x: target.position[0] + selectedSeat.position.x - sourceX,
      z: target.position[1] + selectedSeat.position.z - sourceZ });
  }

  return (
    <main className="admin-layout-page">
      <header className="alp-header">
        <div><p className="alp-eyebrow">SEATSPACE ADMINISTRATION</p><h1>Library layout</h1><p>Edits are versioned and saved to PostgreSQL. Existing seat IDs and booking history are retained.</p></div>
        <button className="alp-secondary" onClick={onHome}>Back to SeatSpace</button>
      </header>
      <div className="alp-toolbar">
        <div className="alp-floor-tabs" aria-label="Choose a floor">
          {[3, 4].map((floor) => <button key={floor} className={floorNumber === floor ? "active" : ""} aria-pressed={floorNumber === floor} onClick={() => selectFloor(floor)}>{floor === 3 ? "3rd Floor" : "4th Floor"}</button>)}
        </div>
        <span className="alp-version">{snapshot ? `Layout version ${snapshot.layoutVersion}` : "Loading layout…"}</span>
        <button className="alp-secondary" disabled={busy} onClick={() => loadFloor(floorNumber)}>Refresh</button>
        <button className="alp-secondary" onClick={async () => {
          try { setAuditEvents((await apiRequest("/api/admin/layout/audit")).events); }
          catch (failure) { setError(failure.message); }
        }}>View change history</button>
      </div>
      {auditEvents && <section className="alp-section"><h2>Layout change history</h2>
        <button className="alp-secondary" onClick={() => setAuditEvents(null)}>Close history</button>
        {auditEvents.length === 0 && <p>No layout changes recorded.</p>}
        {auditEvents.map((event) => <details key={event.id}><summary>{new Date(event.occurredAt).toLocaleString()} · {event.actor} · {event.action} · {event.entityId}</summary>
          <pre>{JSON.stringify({ before: event.oldValues, after: event.newValues }, null, 2)}</pre></details>)}
      </section>}
      {error && <div className="alp-message error" role="alert">{error}</div>}
      {notice && <div className="alp-message success" role="status">{notice}</div>}
      <AdminAssistant onChanged={() => loadFloor(floorNumber, true).catch(() => {})} />
      {!snapshot ? <div className="alp-loading" role="status">Loading the database-backed floor plan…</div> : (
        <div className="alp-workspace">
          <section className="alp-plan-card" aria-label={`${snapshot.label} layout editor`}>
            <div className="alp-plan-heading"><div><h2>{snapshot.label}</h2><p>Choose a table or individual chair to edit. Inactive records are shown dashed.</p></div><span>{snapshot.tables.filter((table) => table.isActive).length} active tables · {snapshot.tables.reduce((total, table) => total + activeSeatCount(table), 0)} active seats</span></div>
            <svg ref={plan}
              onClick={event => {if (paletteKind) placeItem(event,paletteKind);}} className="alp-plan" viewBox={`${bounds.minX} ${bounds.minZ} ${bounds.width} ${bounds.height}`} role="img" aria-label={`${snapshot.label} floor plan with selectable tables and seats`}>
              {(snapshot.layout.zones ?? []).map((zone) => <rect key={zone.id} x={zone.x-zone.w/2} y={zone.z-zone.d/2} width={zone.w} height={zone.d} fill={zone.color || "#f6f0df"} stroke="#a7b0b9" strokeWidth="0.04" />)}
              {(snapshot.layout.walls ?? []).map((wall, index) => <line key={`wall-${index}`} x1={wall.x1} y1={wall.z1} x2={wall.x2} y2={wall.z2} stroke="#18212b" strokeWidth="0.22" strokeLinecap="square" />)}
              {snapshot.tables.map((table) => {
                const preview = selectedTableId === table.id && tableForm;
                const [x, z] = preview ? [Number(preview.x), Number(preview.z)] : table.position; const [halfW, halfD] = table.dimensions;
                const tableSelected = selectedTableId === table.id;
                return <g key={table.id} className={`alp-table ${table.isActive ? "" : "inactive"}`} onClick={(event) => event.stopPropagation()} onPointerDown={(event) => dragTable(event, table)} onPointerMove={(event) => moveTable(event, table)} onPointerUp={finishDrag} role="button" tabIndex={table.isActive ? 0 : -1} aria-disabled={!table.isActive} aria-label={`${table.label}, ${activeSeatCount(table)} active seats`} style={{touchAction:"none",cursor:table.isActive?"grab":"default"}}>
                  <rect transform={`rotate(${-Number(preview ? preview.rotation : table.rotation || 0) * 180 / Math.PI} ${x} ${z})`} x={tableForm && tableSelected ? Number(tableForm.x)-halfW : x-halfW} y={tableForm && tableSelected ? Number(tableForm.z)-halfD : z-halfD} width={Math.max(halfW*2,0.45)} height={Math.max(halfD*2,0.35)} rx="0.08" fill={tableSelected ? "#75b8a1" : table.isActive ? "#bb8a56" : "#8f969c"} stroke={tableSelected ? "#0f5947" : "#593c25"} strokeWidth={tableSelected ? "0.10" : "0.045"} strokeDasharray={table.isActive ? undefined : "0.16 0.1"} />
                  <text x={x} y={z} textAnchor="middle" dominantBaseline="middle">{table.label}</text>
                  {table.seats.map((seat) => <circle key={seat.id} className={`alp-seat ${seat.isActive ? "" : "inactive"} ${selectedSeatId === seat.id ? "selected" : ""}`} cx={selectedSeatId === seat.id && seatForm ? seatForm.x : preview ? x + Math.cos(preview.rotation-(table.rotation||0))*(seat.position.x-table.position[0]) + Math.sin(preview.rotation-(table.rotation||0))*(seat.position.z-table.position[1]) : seat.position.x} cy={selectedSeatId === seat.id && seatForm ? seatForm.z : preview ? z - Math.sin(preview.rotation-(table.rotation||0))*(seat.position.x-table.position[0]) + Math.cos(preview.rotation-(table.rotation||0))*(seat.position.z-table.position[1]) : seat.position.z} r="0.115" fill={seat.isActive ? "#196dc2" : "#9aa3ad"} stroke={selectedSeatId === seat.id ? "#f4ba3e" : "#ffffff"} strokeWidth="0.055" style={{touchAction:"none",cursor:seat.isActive?"grab":"default"}} onPointerDown={(event) => dragSeat(event, seat, table)} onPointerMove={(event) => moveSeat(event, seat)} onPointerUp={finishDrag} onClick={(event) => { event.stopPropagation();  }} />)}
                </g>;
              })}
            </svg>
          </section>
          <aside className="alp-palette alp-section">
            <h2>Place furniture</h2>
            {ghost && <span aria-hidden="true" className={"alp-ghost "+ghost.kind} style={{left:ghost.left,top:ghost.top}}/>}
            <p>Drag a symbol onto the plan. Or select it, then click a position.</p>
            {["table","chair"].map(kind => <button key={kind} type="button" className="alp-palette-item"
              disabled={busy} draggable={false} aria-pressed={paletteKind===kind}
              onClick={event=>{if(event.detail===0) setPaletteKind(kind)}}
              onPointerDown={event=>{
                if(event.button!==0 || !event.isPrimary) return;
                event.preventDefault();
                event.currentTarget.setPointerCapture(event.pointerId);
                origin.current=[event.clientX,event.clientY];
              }}
              onPointerMove={event=>{
                if(origin.current && event.currentTarget.hasPointerCapture(event.pointerId))
                  setGhost({kind,left:event.clientX,top:event.clientY});
              }}
              onPointerCancel={clearGhost}
              onLostPointerCapture={clearGhost}
              onPointerUp={event=>{
                if(!origin.current || !event.isPrimary) return;
                const [x,y]=origin.current;
                clearGhost();
                if(Math.hypot(x-event.clientX,y-event.clientY)<5) {
                  setPaletteKind(paletteKind===kind ? null : kind);
                } else placeItem(event,kind);
              }}>
              <svg viewBox="0 0 80 60" width="80" height="60" aria-hidden="true">
                {kind==="table" ? <rect x="15" y="12" width="50" height="36" rx="4" fill="#bb8a56" stroke="#593c25" strokeWidth="3"/> :
                  <circle cx="40" cy="30" r="12" fill="#196dc2" stroke="white" strokeWidth="3"/>}
              </svg>
              <strong>{kind==="table" ? "Table" : "Chair"}</strong>
            </button>)}
            {paletteKind && <p role="status">Click the plan to place a {paletteKind}.</p>}
          </aside>
          <dialog ref={popup} className="alp-edit-dialog" onCancel={event => {event.preventDefault();cancelEdit();}}>
            <button className="alp-secondary" disabled={busy} onClick={cancelEdit}>Cancel changes</button>
            <h2>Review and confirm placement</h2>
            {error && <p className="alp-message error" role="alert">{error}</p>}
            {selectedTable && tableForm && (
              <section className="alp-section"><p className="alp-eyebrow">TABLE · {selectedTable.id}</p><h2>Edit table</h2>
                <form onSubmit={saveTable} className="alp-form">
                  <label>Label<input value={tableForm.label} onChange={(event) => setTableForm({ ...tableForm, label: event.target.value })} required maxLength="80" /></label>
                  <p className="alp-hint">Drag the table on the floor plan to move it. Its position updates here.</p>
                  <div className="alp-grid2"><label>Half-width<input type="number" step="0.01" min="0.2" value={tableForm.width} onChange={(event) => setTableForm({ ...tableForm, width: event.target.value })} required /></label><label>Half-depth<input type="number" step="0.01" min="0.2" value={tableForm.depth} onChange={(event) => setTableForm({ ...tableForm, depth: event.target.value })} required /></label></div>
                  <label>Rotate table (degrees)<input type="number" min={-360} max={360} step="1" value={Number(tableForm.rotation) * 180 / Math.PI} onChange={(event) => setTableForm({ ...tableForm, rotation: Number(event.target.value) * Math.PI / 180 })} required /></label>
                  <label>Move to floor<select value={tableForm.targetFloorNumber} onChange={(event) => setTableForm({ ...tableForm, targetFloorNumber: Number(event.target.value) })}><option value="3">3rd Floor</option><option value="4">4th Floor</option></select></label>
                  <label className="alp-check"><input type="checkbox" checked={tableForm.outdoor} onChange={(event) => setTableForm({ ...tableForm, outdoor: event.target.checked })} /> Outdoor table</label>
                  <p className="alp-hint">Moving or rotating the table also moves its seats. Current or upcoming bookings block a move.</p>
                  <button className="alp-primary" disabled={busy}>Confirm table placement</button>
                </form>
                <div className="alp-row-actions"><button className="alp-secondary" onClick={() => { setSeatForm({ number: Math.max(0,...selectedTable.seats.map((seat) => seat.number))+1, x: selectedTable.position[0], z: selectedTable.position[1]+selectedTable.dimensions[1]+0.3, rotation: 0 }); setSelectedSeatId(""); }}>Add seat</button><button className="alp-danger" disabled={busy} onClick={deactivateTable}>Deactivate table</button></div>
                <h3>Seats</h3><div className="alp-seat-list">{selectedTable.seats.map((seat) => <button key={seat.id} className={selectedSeatId === seat.id ? "selected" : ""} onClick={() => selectSeat(seat, selectedTable)}><span>{`S${seat.number}`}</span><small>{seat.isActive ? seat.bookingStatus : "Inactive"} · {seat.id}</small></button>)}</div>
              </section>
            )}
            {selectedSeat && seatForm && (
              <section className="alp-section"><p className="alp-eyebrow">SEAT · {selectedSeat.id}</p><h2>Edit seat</h2><p className="alp-hint">Seat ID stays the same when you move it. Current/upcoming bookings prevent a move or deactivation.</p>
                <form onSubmit={saveSeat} className="alp-form">
                  <label>Destination floor<select value={seatForm.destinationFloor || floorNumber} onChange={(event) => setSeatForm({ ...seatForm, destinationFloor: Number(event.target.value), tableId: "" })}><option value={3}>3rd Floor</option><option value={4}>4th Floor</option></select></label>
                  <label>Destination table<select required value={seatForm.tableId} onChange={(event) => changeDestinationTable(event.target.value)}><option value="">Choose a table</option>{((seatForm.destinationFloor || floorNumber) === floorNumber ? snapshot : destinationSnapshot)?.tables.filter((table) => table.isActive).map((table) => <option key={table.id} value={table.id}>{table.label} · {table.id}</option>)}</select></label>
                  <label>Seat number / label<input type="number" min="1" max="100" value={seatForm.number} onChange={(event) => setSeatForm({ ...seatForm, number: event.target.value })} required /></label>
                  <p className="alp-hint">Drag this chair on the floor plan to place it.</p>
                  <label>Rotate chair (degrees)<input type="number" min={-360} max={360} step="1" value={Number(seatForm.rotation) * 180 / Math.PI} onChange={(event) => setSeatForm({ ...seatForm, rotation: Number(event.target.value) * Math.PI / 180 })} required /></label>
                  <button className="alp-primary" disabled={busy}>Confirm seat placement</button>
                </form>
                {selectedSeat.isActive && <button className="alp-danger wide" disabled={busy} onClick={deactivateSeat}>Deactivate seat</button>}
              </section>
            )}
            {seatForm && !selectedSeat && selectedTable && (
              <section className="alp-section"><p className="alp-eyebrow">NEW SEAT</p><h2>Add to {selectedTable.label}</h2><form onSubmit={addSeat} className="alp-form">
                <label>Table<select value={selectedTableId} onChange={event => {
                  const table=snapshot.tables.find(t=>t.id===event.target.value);
                  setSelectedTableId(table.id);setSeatForm({...seatForm,number:Math.max(0,...table.seats.map(s=>s.number))+1});
                }}>{snapshot.tables.filter(t=>t.isActive).map(t=><option key={t.id} value={t.id}>{t.label} · {t.id}</option>)}</select></label>
                <label>Number of seats<input type="number" min="1" max="32" value={seatForm.count || 1} onChange={(event) => setSeatForm({ ...seatForm, count: event.target.value })} required /></label>
                <p className="alp-hint">Additional seats are spaced 0.55 units along the table. Review their positions after saving.</p>
                <label>Seat number<input type="number" min="1" max="100" value={seatForm.number} onChange={(event) => setSeatForm({ ...seatForm, number: event.target.value })} required /></label>
                <p className="alp-hint">Drag chairs on the floor plan to arrange them.</p>
                <label>Rotate chair (degrees)<input type="number" min={-360} max={360} step="1" value={Number(seatForm.rotation) * 180 / Math.PI} onChange={(event) => setSeatForm({ ...seatForm, rotation: Number(event.target.value) * Math.PI / 180 })} required /></label>
                <div className="alp-row-actions"><button type="button" className="alp-secondary" onClick={cancelEdit}>Cancel</button><button className="alp-primary" disabled={busy}>Add seat</button></div>
              </form></section>
            )}
            {!selectedTable && !selectedSeat && (
              <section className="alp-section"><p className="alp-eyebrow">CREATE</p><h2>Add table</h2><p className="alp-hint">Choose a label and seat count, then confirm the dropped position.</p>
                <form onSubmit={addTable} className="alp-form">
                  <label>Table label<input value={newTable.label} onChange={(event) => setNewTable({ ...newTable, label: event.target.value })} placeholder="e.g. T25" required maxLength="80" /></label>
                  <label>Number of seats<input type="number" min="1" max="32" value={newTable.seatCount} onChange={(event) => setNewTable({ ...newTable, seatCount: event.target.value })} required /></label>
                  <p>Placement selected on the floor plan.</p>
                  <div className="alp-grid2"><label>Half-width<input type="number" step="0.01" min="0.2" value={newTable.width} onChange={(event) => setNewTable({ ...newTable, width: event.target.value })} required /></label><label>Half-depth<input type="number" step="0.01" min="0.2" value={newTable.depth} onChange={(event) => setNewTable({ ...newTable, depth: event.target.value })} required /></label></div>
                  <label className="alp-check"><input type="checkbox" checked={newTable.outdoor} onChange={(event) => setNewTable({ ...newTable, outdoor: event.target.checked })} /> Outdoor table</label>
                  <button className="alp-primary" disabled={busy || !snapshot}>Add table and seats</button>
                </form>
              </section>
            )}
          </dialog>
        </div>
      )}
    </main>
  );
}
