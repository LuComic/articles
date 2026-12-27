<script lang="ts">
	import { onMount } from 'svelte';
	import { afterNavigate } from '$app/navigation';
	import { resolve } from '$app/paths';
	import Sparkles from '@lucide/svelte/icons/sparkles';
	import X from '@lucide/svelte/icons/x';
	import BookOpen from '@lucide/svelte/icons/book-open';
	import type { NewsCard } from '$lib/newsDashboard.js';
	import Bookmark from './Bookmark.svelte';
	import Keywords from './Keywords.svelte';

	let { item, close }: { item: NewsCard; close: () => void } = $props();
	let dialog: HTMLDialogElement;
	onMount(() => dialog.showModal());
	afterNavigate(({ type }) => {
		if (type !== 'enter') dialog.close();
	});
</script>

<dialog
	bind:this={dialog}
	onclose={close}
	aria-labelledby="summary-title"
	class="m-auto max-h-[85dvh] w-[min(92vw,37rem)] rounded-3xl bg-[#171923] p-6 text-white shadow-2xl backdrop:bg-black/70 backdrop:backdrop-blur-sm sm:p-9"
	closedby="any"
>
	<div class="flex items-center justify-between">
		<p class="flex items-center gap-2 font-semibold text-(--ai)">
			<Sparkles size={20} />AI kokkuvõte
		</p>
		<button class="icon-btn" aria-label="Sulge" onclick={() => dialog.close()}>
			<X size={20} />
		</button>
	</div>
	<h2 id="summary-title" class="section-title mt-5 wrap-anywhere">{item.title}</h2>
	<p class="mt-3 text-sm text-(--muted)">{item.sourceName} · {item.publishedLabel}</p>
	<p class="my-6 leading-relaxed wrap-anywhere text-slate-200">{item.aiSummary}</p>
	<Keywords words={item.keywords} />
	<p class="my-6 text-sm text-(--muted)">
		Tehisaru võib eksida. Kontrolli olulisi üksikasju algallikast.
	</p>
	<div class="flex gap-3">
		<a class="btn primary" href={resolve('/article/[slug]', { slug: item.slug })}>
			<BookOpen size={19} />Loe artiklit
		</a>
		<Bookmark articleId={item.id} />
	</div>
</dialog>
