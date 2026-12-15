"use client";

import {
	createContext,
	type ReactNode,
	useCallback,
	useContext,
	useEffect,
	useState,
} from "react";
import { useCrdt } from "@/lib/hooks/use-crdt";

const HOME_DOC = "home-letters";

type Presence = ReturnType<typeof useCrdt> & { shareLetters: () => void };

const PresenceContext = createContext<Presence | null>(null);

export function PresenceProvider({ children }: { children: ReactNode }) {
	const [letters, setLetters] = useState(false);
	const crdt = useCrdt(HOME_DOC, { document: letters });
	const shareLetters = useCallback(() => setLetters(true), []);

	return (
		<PresenceContext.Provider value={{ ...crdt, shareLetters }}>
			{children}
		</PresenceContext.Provider>
	);
}

export function usePresence() {
	const ctx = useContext(PresenceContext);

	if (!ctx) throw new Error("usePresence must be used within PresenceProvider");

	return ctx;
}

export function useSharedLetters() {
	const presence = usePresence();
	const { shareLetters } = presence;

	useEffect(() => shareLetters(), [shareLetters]);

	return presence;
}
