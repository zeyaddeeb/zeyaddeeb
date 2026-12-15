"use client";

import { crdtWsBase } from "@zeyaddeeb/ui/crdt";
import type { RgaDocument } from "@zeyaddeeb/wasm/crdt";
import { useCallback, useEffect, useRef, useState } from "react";
import { useCrdtWasm } from "./use-wasm";

export type SyncStatus = "connecting" | "online" | "offline";

export interface RgaEntry {
	site: number;
	clock: number;
	value: string;
	deleted: boolean;
}

export interface OpLogEntry {
	dir: "local" | "remote";
	label: string;
}

export interface RemoteCursor {
	peer: number;
	x: number;
	y: number;
	at: number;
}

const CURSOR_TTL = 6_000;

interface CharId {
	site: number;
	clock: number;
}

type CrdtOp =
	| { type: "insert"; id: CharId; parent: CharId | null; value: string }
	| { type: "delete"; id: CharId };

type ServerMsg =
	| { type: "init"; ops: CrdtOp[]; peer: number; peers: number }
	| { type: "op"; op: CrdtOp }
	| { type: "presence"; peers: number }
	| { type: "cursor"; peer: number; x: number; y: number }
	| { type: "leave"; peer: number }
	| { type: "error"; message: string };

const BACKOFF = [1_000, 2_000, 4_000, 8_000, 15_000];
const MAX_LOG = 8;

export interface CrdtOptions {
	wsBase?: string;
	document?: boolean;
}

export function useCrdt(
	docId: string,
	{ wsBase, document = true }: CrdtOptions = {},
) {
	const { wasm } = useCrdtWasm(document);

	const docRef = useRef<RgaDocument | null>(null);
	const historyRef = useRef<CrdtOp[]>([]);
	const wsRef = useRef<WebSocket | null>(null);
	const pendingRef = useRef<CrdtOp[]>([]);
	const retryRef = useRef(0);
	const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	const mountedRef = useRef(false);
	const docIdRef = useRef(docId);

	docIdRef.current = docId;

	const siteIdRef = useRef(0);

	const [text, setText] = useState("");
	const [sequence, setSequence] = useState<RgaEntry[]>([]);
	const [status, setStatus] = useState<SyncStatus>("connecting");
	const [opLog, setOpLog] = useState<OpLogEntry[]>([]);
	const [pendingCount, setPendingCount] = useState(0);
	const [totalOps, setTotalOps] = useState(0);
	const [replayedOps, setReplayedOps] = useState(0);
	const [peer, setPeer] = useState<number | null>(null);
	const [peers, setPeers] = useState<number | null>(null);
	const [cursors, setCursors] = useState<RemoteCursor[]>([]);
	const lastCursorSentRef = useRef(0);

	const syncState = useCallback(() => {
		const doc = docRef.current;

		if (!doc) return;

		setText(doc.text());

		try {
			setSequence(JSON.parse(doc.inspect()) as RgaEntry[]);
		} catch {}
	}, []);

	const pushLog = useCallback((dir: "local" | "remote", label: string) => {
		setOpLog((prev) => [{ dir, label }, ...prev].slice(0, MAX_LOG));
	}, []);

	const enqueueOrSend = useCallback((op: CrdtOp) => {
		if (wsRef.current?.readyState === WebSocket.OPEN) {
			wsRef.current.send(JSON.stringify({ type: "op", op }));
		} else {
			pendingRef.current.push(op);
			setPendingCount(pendingRef.current.length);
		}
	}, []);

	const flushPending = useCallback((ws: WebSocket) => {
		for (const op of pendingRef.current)
			ws.send(JSON.stringify({ type: "op", op }));

		pendingRef.current = [];
		setPendingCount(0);
	}, []);

	useEffect(() => {
		if (!document || !wasm) return;

		const site = Math.floor(Math.random() * 0xffffffff);
		const doc = new wasm.RgaDocument(site);

		if (historyRef.current.length > 0)
			doc.apply_batch(JSON.stringify(historyRef.current));

		siteIdRef.current = site;
		docRef.current = doc;
		syncState();

		return () => {
			if (docRef.current === doc) docRef.current = null;

			doc.free();
		};
	}, [document, wasm, syncState]);

	useEffect(() => {
		mountedRef.current = true;

		const baseUrl = crdtWsBase(wsBase);

		function scheduleReconnect() {
			if (!mountedRef.current) return;

			const delay =
				BACKOFF[Math.min(retryRef.current, BACKOFF.length - 1)] ?? 15_000;

			retryRef.current++;
			timerRef.current = setTimeout(openSocket, delay);
		}

		function openSocket() {
			if (!mountedRef.current) return;

			if (timerRef.current) clearTimeout(timerRef.current);

			const wsUrl = `${baseUrl}/ws/${encodeURIComponent(docIdRef.current)}`;
			let ws: WebSocket;

			try {
				ws = new WebSocket(wsUrl);
			} catch (error) {
				setStatus("offline");
				console.warn("[crdt] websocket refused", { wsUrl, error });

				return;
			}

			wsRef.current = ws;
			setStatus("connecting");

			ws.onopen = () => {
				if (!mountedRef.current || wsRef.current !== ws) {
					ws.close();

					return;
				}

				ws.send(JSON.stringify({ type: "join" }));
			};

			ws.onmessage = (e: MessageEvent) => {
				if (!mountedRef.current || wsRef.current !== ws) return;

				try {
					const msg = JSON.parse(e.data as string) as ServerMsg;

					if (msg.type === "init") {
						historyRef.current = [...msg.ops, ...pendingRef.current];
						docRef.current?.apply_batch(JSON.stringify(msg.ops));
						setStatus("online");
						retryRef.current = 0;
						flushPending(ws);
						syncState();
						setReplayedOps(msg.ops.length);

						if (typeof msg.peer === "number") setPeer(msg.peer);

						if (typeof msg.peers === "number") setPeers(msg.peers);

						pushLog("remote", `init — ${msg.ops.length} ops`);
					} else if (msg.type === "op") {
						historyRef.current.push(msg.op);
						docRef.current?.apply_remote(JSON.stringify(msg.op));
						syncState();

						const o = msg.op;

						pushLog(
							"remote",
							o.type === "insert" ? `insert '${o.value}'` : "delete",
						);
					} else if (msg.type === "presence") {
						if (typeof msg.peers === "number") setPeers(msg.peers);
					} else if (msg.type === "cursor") {
						const { peer: p, x, y } = msg;

						if (
							typeof p !== "number" ||
							typeof x !== "number" ||
							typeof y !== "number"
						)
							return;

						const now = Date.now();

						setCursors((prev) => [
							...prev.filter((c) => c.peer !== p && now - c.at < CURSOR_TTL),
							{ peer: p, x, y, at: now },
						]);
					} else if (msg.type === "leave") {
						const p = msg.peer;

						setCursors((prev) => prev.filter((c) => c.peer !== p));
					}
				} catch {}
			};

			ws.onerror = () => {
				if (mountedRef.current && wsRef.current === ws) {
					setStatus("offline");
					console.warn("[crdt] websocket error", { wsUrl });
				}
			};

			ws.onclose = () => {
				if (!mountedRef.current || wsRef.current !== ws) return;

				setStatus("offline");
				setPeers(null);
				setCursors([]);
				console.warn("[crdt] websocket closed", { wsUrl });
				scheduleReconnect();
			};
		}

		function closeForCache() {
			if (timerRef.current) clearTimeout(timerRef.current);

			const ws = wsRef.current;

			wsRef.current = null;
			ws?.close();
		}

		function reopenFromCache(event: PageTransitionEvent) {
			if (!event.persisted) return;

			retryRef.current = 0;
			setPeers(null);
			setCursors([]);
			openSocket();
		}

		window.addEventListener("pagehide", closeForCache);
		window.addEventListener("pageshow", reopenFromCache);
		openSocket();

		return () => {
			mountedRef.current = false;
			window.removeEventListener("pagehide", closeForCache);
			window.removeEventListener("pageshow", reopenFromCache);

			if (timerRef.current) clearTimeout(timerRef.current);

			wsRef.current?.close();
		};
	}, [wsBase, flushPending, syncState, pushLog]);

	useEffect(() => {
		const id = setInterval(() => {
			const now = Date.now();

			setCursors((prev) => {
				const next = prev.filter((c) => now - c.at < CURSOR_TTL);

				return next.length === prev.length ? prev : next;
			});
		}, 2_000);

		return () => clearInterval(id);
	}, []);

	const sendCursor = useCallback((x: number, y: number) => {
		const ws = wsRef.current;

		if (ws?.readyState !== WebSocket.OPEN) return;

		const now = performance.now();

		if (now - lastCursorSentRef.current < 50) return;

		lastCursorSentRef.current = now;
		ws.send(JSON.stringify({ type: "cursor", x, y }));
	}, []);

	const insert = useCallback(
		(pos: number, char: string) => {
			const doc = docRef.current;

			if (!doc) return;

			const op = JSON.parse(doc.insert(pos, char)) as CrdtOp;

			historyRef.current.push(op);
			enqueueOrSend(op);
			setTotalOps((n) => n + 1);
			pushLog("local", `insert '${char}' @${pos}`);
			syncState();
		},
		[enqueueOrSend, pushLog, syncState],
	);

	const del = useCallback(
		(pos: number) => {
			const doc = docRef.current;

			if (!doc) return;

			const opJson = doc.delete(pos);

			if (!opJson) return;

			const op = JSON.parse(opJson) as CrdtOp;

			historyRef.current.push(op);
			enqueueOrSend(op);
			setTotalOps((n) => n + 1);
			pushLog("local", `delete @${pos}`);
			syncState();
		},
		[enqueueOrSend, pushLog, syncState],
	);

	return {
		text,
		sequence,
		status,
		opLog,
		pendingCount,
		totalOps,
		replayedOps,
		peer,
		peers,
		cursors,
		siteId: siteIdRef.current,
		insert,
		delete: del,
		sendCursor,
	};
}
