<script lang="ts">
	import { resolve } from '$app/paths';
	import { getContext } from 'svelte';
	import Sparkles from '@lucide/svelte/icons/sparkles';
	import { sendEvent } from '$lib/userEvents.js';
	import type { NewsCard } from '$lib/newsDashboard.js';
	import ArticleImage from './ArticleImage.svelte';
	import Bookmark from './Bookmark.svelte';

	let {
		item,
		personal = false,
		details = false
	}: { item: NewsCard; personal?: boolean; details?: boolean } = $props();
	const showSummary = getContext<(item: NewsCard) => void>('summary');
</script>

<article class="group relative">
	<a
		href={resolve('/article/[slug]', { slug: item.slug })}
		class="block rounded-xl"
		onclick={() => {
			if (personal) void sendEvent(item.id, 'click');
		}}
	>
		<div class="relative overflow-hidden rounded-xl bg-(--hover-gray)">
			<ArticleImage
				url={item.imageUrl}
				topic={item.topicSlug}
				class="aspect-video transition duration-500 group-hover:scale-105"
			/>
			<div
				class="absolute inset-0 rounded-xl bg-linear-to-t from-black/50 via-transparent ring-1 ring-white/8 ring-inset group-hover:ring-white/35"
			></div>
			<span class="absolute right-3 bottom-2.5 text-xs font-medium text-white drop-shadow">
				{item.readMinutes} min
			</span>
		</div>
		<p class="mt-3 flex items-center gap-2 text-[.8rem] font-medium text-(--muted)">
			<span class="truncate">{item.sourceName}</span>
			{#if item.publishedAt}<span>·</span><time
					datetime={item.publishedAt}
					title={item.publishedLabel}
					class="whitespace-nowrap"
				>
					{item.publishedLabel.split(' ').slice(0, 2).join(' ')}
				</time>{/if}
		</p>
		<h3
			class="mt-1.5 text-[clamp(1rem,1.26vw,1.4rem)] leading-snug font-semibold tracking-[-.018em] text-pretty wrap-anywhere transition group-hover:text-(--accent)"
		>
			{item.title}
		</h3>
		{#if details}<p class="mt-2 line-clamp-3 text-sm leading-relaxed text-(--muted)">
				{item.summary}
			</p>{/if}
	</a>
	<div class="absolute top-2.5 right-2.5"><Bookmark articleId={item.id} small /></div>
	{#if item.aiSummary}
		<button
			aria-label={`AI kokkuvõte: ${item.title}`}
			title="AI kokkuvõte"
			class="absolute top-2.5 left-2.5 flex h-8 items-center gap-1 rounded-lg bg-[#0b0c1c]/75 px-2.5 text-xs font-semibold backdrop-blur-md transition hover:bg-indigo-950"
			onclick={() => showSummary(item)}
		>
			<Sparkles size={15} class="text-(--ai)" />AI
		</button>
	{/if}
</article>
