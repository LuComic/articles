<script lang="ts">
	import { getContext } from 'svelte';
	import type { SvelteSet } from 'svelte/reactivity';
	import { page } from '$app/state';
	import { invalidate } from '$app/navigation';
	import Bookmark from '@lucide/svelte/icons/bookmark';
	import LoaderCircle from '@lucide/svelte/icons/loader-circle';
	import { sendEvent } from '$lib/userEvents.js';

	let { articleId, small = false }: { articleId: number; small?: boolean } = $props();
	const pending = getContext<SvelteSet<number>>('pendingBookmarks');
	const saved = $derived(page.data.savedIds?.includes(articleId) ?? false);
	const label = $derived(saved ? 'Eemalda salvestatutest' : 'Salvesta artikkel');
	let failed = $state(false);

	async function toggle() {
		const id = articleId;
		pending.add(id);
		try {
			failed = !(await sendEvent(id, 'bookmark', { remove: saved }));
			if (!failed) await invalidate('app:bookmarks');
		} finally {
			pending.delete(id);
		}
	}
</script>

<div class="relative inline-flex">
	<button
		type="button"
		class="icon-btn backdrop-blur-md {small
			? 'size-9 bg-black/50 hover:bg-black/80!'
			: 'size-12 border border-white/15'}"
		disabled={pending.has(articleId)}
		onclick={toggle}
		aria-pressed={saved}
		aria-label={label}
		title={label}
	>
		{#if pending.has(articleId)}<LoaderCircle class="animate-spin" size={18} />{:else}
			<Bookmark size={small ? 17 : 21} fill={saved ? 'currentColor' : 'none'} />
		{/if}
	</button>
	{#if failed}<span
			class="absolute top-full right-0 z-10 mt-1 w-36 rounded-lg bg-red-950 p-2 text-xs"
			role="alert"
		>
			Muudatus ebaõnnestus. Proovi uuesti.
		</span>{/if}
</div>
