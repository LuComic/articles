<script lang="ts">
	import {
		ANDMED,
		DEFAULT_COLORS,
		HILJUTINE,
		KLIIMA,
		MAJANDUS,
		RAHANDUS,
		TURVALISUS,
		VALITSUS
	} from '$lib/colors.js';

	let {
		topic = null,
		class: className = '',
		columns = 16,
		rows = 8
	}: {
		topic?: string | null;
		class?: string;
		columns?: number;
		rows?: number;
	} = $props();

	const palettes: Record<string, string[]> = {
		andmed: ANDMED,
		hiljutine: HILJUTINE,
		kliima: KLIIMA,
		majandus: MAJANDUS,
		rahandus: RAHANDUS,
		turvalisus: TURVALISUS,
		valitsus: VALITSUS
	};
	const corners = ['rounded-tl-full', 'rounded-tr-full', 'rounded-bl-full', 'rounded-br-full'];
	const tiles = $derived.by(() => {
		const key = topic?.toLocaleLowerCase('et-EE') ?? '';
		const palette = palettes[key] ?? DEFAULT_COLORS;
		let seed = 0;
		for (const letter of key) seed = Math.imul(seed ^ letter.charCodeAt(0), 2654435761);

		return Array.from({ length: columns * rows }, (_, index) => {
			const mixed = Math.imul(seed + index * 1013904223, 2246822519);
			const hash = (mixed ^ (mixed >>> 15)) >>> 0;
			return {
				color: palette[hash % palette.length],
				corner: corners[(hash >>> 8) % corners.length]
			};
		});
	});
</script>

<div class={`relative w-full overflow-hidden rounded-sm ${className}`} aria-hidden="true">
	<div
		class="absolute inset-0 grid"
		style:grid-template-columns={`repeat(${columns}, minmax(0, 1fr))`}
		style:grid-template-rows={`repeat(${rows}, minmax(0, 1fr))`}
	>
		{#each tiles as tile, index (index)}
			<div class={tile.corner} style:background-color={tile.color}></div>
		{/each}
	</div>
</div>
