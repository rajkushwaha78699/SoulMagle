import React, { useEffect, useRef, useState } from "react";

export default function VideoChat({ wsRef, userId }) {
  const localRef = useRef(null);
  const remoteRef = useRef(null);
  const pcRef = useRef(null);
  const [status, setStatus] = useState("idle");
  const [messages, setMessages] = useState([]);
  const [text, setText] = useState("");
  const peerIdRef = useRef(null);

  useEffect(() => {
    const ws = wsRef.current;
    if (!ws) return;

    ws.onmessage = async (ev) => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch (e) { return; }

      if (msg.type === "waiting") {
        setStatus("waiting");
      } else if (msg.type === "matched") {
        setStatus("matched");
        // store peer id for future reference
        peerIdRef.current = msg.peer_id;
        // decide caller by lexicographic comparison of ids (stable)
        if (userId && msg.peer_id) {
          // caller if our id > peer id (string compare is fine for UUIDs)
          if (userId > msg.peer_id) {
            await startAsCaller();
          }
          // else wait for offer -> handleOffer will run
        } else {
          // fallback: start as caller if unable to compare
          await startAsCaller();
        }
      } else if (msg.type === "offer") {
        await handleOffer(msg.payload);
      } else if (msg.type === "answer") {
        await handleAnswer(msg.payload);
      } else if (msg.type === "ice") {
        if (pcRef.current) {
          try { await pcRef.current.addIceCandidate(msg.payload); } catch (e) { console.warn("ICE add failed", e); }
        }
      } else if (msg.type === "partner_left") {
        cleanup();
        setStatus("partner_left");
      } else if (msg.type === "chat") {
        setMessages(prev => [...prev, { from: "peer", text: msg.text }]);
      }
    };

    return () => {
      // keep ws.onmessage for other components; do not null it globally
    };
    // eslint-disable-next-line
  }, [wsRef.current, userId]);

  async function getLocalStream() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
      if (localRef.current) localRef.current.srcObject = stream;
      return stream;
    } catch (e) {
      alert("Camera/mic access required.");
      throw e;
    }
  }

  function makePC() {
    const pc = new RTCPeerConnection({
      iceServers: [{ urls: "stun:stun.l.google.com:19302" }]
    });

    pc.ontrack = (ev) => {
      if (remoteRef.current) remoteRef.current.srcObject = ev.streams[0];
    };

    pc.onicecandidate = (evt) => {
      const ws = wsRef.current;
      if (evt.candidate && ws && ws.readyState === 1) {
        ws.send(JSON.stringify({ type: "ice", payload: evt.candidate }));
      }
    };

    pc.onconnectionstatechange = () => {
      if (!pc) return;
      const st = pc.connectionState;
      if (st === "connected") setStatus("connected");
      if (st === "failed" || st === "disconnected") {
        // try graceful cleanup
        cleanup();
        setStatus("disconnected");
      }
    };

    return pc;
  }

  async function startAsCaller() {
    const ws = wsRef.current;
    setStatus("starting");
    // prevent duplicate PCs
    if (pcRef.current) cleanup();

    const pc = makePC();
    pcRef.current = pc;

    const localStream = await getLocalStream();
    localStream.getTracks().forEach(t => pc.addTrack(t, localStream));

    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);

    if (ws && ws.readyState === 1) {
      ws.send(JSON.stringify({ type: "offer", payload: offer }));
      setStatus("offer_sent");
    } else {
      setStatus("ws_not_ready");
    }
  }

  async function handleOffer(offer) {
    const ws = wsRef.current;
    setStatus("answering");
    if (pcRef.current) cleanup();
    const pc = makePC();
    pcRef.current = pc;

    const localStream = await getLocalStream();
    localStream.getTracks().forEach(t => pc.addTrack(t, localStream));

    await pc.setRemoteDescription(offer);
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);

    if (ws && ws.readyState === 1) {
      ws.send(JSON.stringify({ type: "answer", payload: answer }));
    }
    setStatus("connected");
  }

  async function handleAnswer(answer) {
    const pc = pcRef.current;
    if (!pc) return;
    await pc.setRemoteDescription(answer);
    setStatus("connected");
  }

  function cleanup() {
    if (pcRef.current) {
      try { pcRef.current.getSenders?.().forEach(s => { try { s.track?.stop(); } catch {} }); } catch {}
      try { pcRef.current.close(); } catch {}
      pcRef.current = null;
    }
    if (remoteRef.current) remoteRef.current.srcObject = null;
    try { if (localRef.current && localRef.current.srcObject) {
      localRef.current.srcObject.getTracks().forEach(t => t.stop());
      localRef.current.srcObject = null;
    } } catch {}
  }

  function leave() {
    const ws = wsRef.current;
    if (ws && ws.readyState === 1) ws.send(JSON.stringify({ type: "leave" }));
    cleanup();
    setStatus("left");
  }

  function skip() {
    const ws = wsRef.current;
    if (ws && ws.readyState === 1) ws.send(JSON.stringify({ type: "skip" }));
    cleanup();
    setStatus("skipping");
  }

  function sendChat() {
    const ws = wsRef.current;
    if (text.trim() && ws && ws.readyState === 1) {
      ws.send(JSON.stringify({ type: "chat", text }));
      setMessages(prev => [...prev, { from: "me", text }]);
      setText("");
    }
  }

  return (
    <div className="video-area">
      <div className="videos">
        <div>
          <h4>Local</h4>
          <video ref={localRef} autoPlay playsInline muted className="vid" />
        </div>
        <div>
          <h4>Remote</h4>
          <video ref={remoteRef} autoPlay playsInline className="vid" />
        </div>
      </div>

      <div className="controls">
        <div>Status: {status}</div>
        <button onClick={skip}>Next</button>
        <button onClick={leave}>Leave</button>
      </div>

      <div className="chat">
        <div className="msgs">
          {messages.map((m, i) => (
            <div key={i} className={m.from === "me" ? "msg me" : "msg peer"}>
              <strong>{m.from}:</strong> {m.text}
            </div>
          ))}
        </div>
        <div className="send">
          <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Say hi..." />
          <button onClick={sendChat}>Send</button>
        </div>
      </div>
    </div>
  );
}
