<script lang="ts">
	import { sendEvent } from '$lib/userEvents.js';

	let { articleId, bookmarked }: { articleId: number; bookmarked: boolean } = $props();
	let saved = $derived(bookmarked);
	let pending = $state(false);
	let failed = $state(false);

	async function toggle() {
		pending = true;
		failed = !(await sendEvent(articleId, 'bookmark', { remove: saved }));
		if (!failed) saved = !saved;
		pending = false;
	}
</script>

<button
	type="button"
	class="inline-flex cursor-pointer items-center gap-1.5 py-2 text-sm hover:underline disabled:opacity-60"
	disabled={pending}
	onclick={toggle}
	aria-pressed={saved}
	aria-label="Salvesta artikkel"
>
	<svg
		width="15"
		height="17"
		viewBox="0 0 15 17"
		aria-hidden="true"
		fill={saved ? 'currentColor' : 'none'}
		stroke="currentColor"
		stroke-linejoin="round"
		stroke-width="1.4"
	>
		<path d="M2 1h11v15l-5.5-4L2 16Z" />
	</svg>
	{saved ? 'Salvestatud' : 'Salvesta'}
</button>
{#if failed}<span role="alert">Muudatus ebaõnnestus. Proovi uuesti.</span>{/if}
