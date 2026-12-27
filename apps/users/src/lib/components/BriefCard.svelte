<script lang="ts">
	import { resolve } from '$app/paths';
	import Sparkles from '@lucide/svelte/icons/sparkles';
	import ArrowUpRight from '@lucide/svelte/icons/arrow-up-right';
	import type { NewsCard } from '$lib/newsDashboard.js';
	import Bookmark from './Bookmark.svelte';
	import Keywords from './Keywords.svelte';

	let { item, compact = false }: { item: NewsCard; compact?: boolean } = $props();
</script>

<article
	class="flex h-full flex-col rounded-2xl bg-linear-to-br from-[#232438] to-[#13151d] p-5 sm:p-6"
>
	<div class="mb-4 flex items-center justify-between gap-3 text-sm">
		<span class="flex min-w-0 items-center gap-2 text-(--ai)">
			<Sparkles size={17} /><span class="truncate">{item.sourceName}</span>
		</span>
		<Bookmark articleId={item.id} small />
	</div>
	<a
		href={resolve('/article/[slug]', { slug: item.slug })}
		class="flex flex-1 flex-col wrap-anywhere"
	>
		<h3 class="text-xl leading-snug font-semibold tracking-tight text-pretty hover:text-(--ai)">
			{item.title}
		</h3>
		<p class="mt-3 mb-5 text-[.97rem] leading-relaxed text-[#c7cad7]">{item.aiSummary}</p>
		<span class="mt-auto flex items-center justify-between text-sm text-(--muted)">
			{item.publishedLabel}<ArrowUpRight size={20} />
		</span>
	</a>
	{#if !compact && item.keywords.length}<div class="mt-5">
			<Keywords words={item.keywords} />
		</div>{/if}
</article>
