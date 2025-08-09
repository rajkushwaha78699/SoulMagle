import React, { useRef, useState, useEffect } from "react";
import VideoChat from "./VideoChat";

export default function App() {
  const [wsUrl, setWsUrl] = useState("ws://localhost:8000/ws");
  const wsRef = useRef(null);
  const [connected, setConnected] = useState(false);
  const [userId, setUserId] = useState(null);
  const [interest, setInterest] = useState("");

  useEffect(() => {
    const ws = new WebSocket(wsUrl);
    wsRef.current = ws;
    ws.onopen = () => setConnected(true);
    ws.onmessage = (e) => {
      try {
        const m = JSON.parse(e.data);
        if (m.type === "welcome") setUserId(m.id);
      } catch {}
    };
    ws.onclose = () => setConnected(false);
    ws.onerror = () => console.error("WS error");
    return () => ws.close();
  }, [wsUrl]);

  const doFind = () => {
    if (!wsRef.current || wsRef.current.readyState !== 1) return alert("WebSocket not connected yet.");
    wsRef.current.send(JSON.stringify({ type: "set_interest", interest }));
    wsRef.current.send(JSON.stringify({ type: "find" }));
  };

  return (
    <div className="app">
      <header>
        <h1>SoulMagle</h1>
        <div className="meta">User: {userId || "—"} | WS: {connected ? "connected" : "disconnected"}</div>
      </header>

      <div className="control-row">
        <input placeholder="Interest (music, chess, movies...)" value={interest} onChange={(e) => setInterest(e.target.value)} />
        <button onClick={doFind}>Find</button>
      </div>

      <VideoChat wsRef={wsRef} />
    </div>
  );
}
