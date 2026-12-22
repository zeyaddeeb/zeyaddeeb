"use client";

import { Component } from "react";

interface SnapshotProps<T> {
	at: unknown;
	take: () => T;
	then: (before: T) => void;
}

export class Snapshot<T> extends Component<SnapshotProps<T>> {
	override getSnapshotBeforeUpdate(previous: SnapshotProps<T>) {
		return Object.is(previous.at, this.props.at)
			? null
			: { before: this.props.take() };
	}

	override componentDidUpdate(
		_props: SnapshotProps<T>,
		_state: unknown,
		taken: { before: T } | null,
	) {
		if (taken) this.props.then(taken.before);
	}

	override render() {
		return null;
	}
}
