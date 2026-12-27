<script lang="ts">
	import { getContext } from 'svelte';
	import { resolve } from '$app/paths';
	import BookOpen from '@lucide/svelte/icons/book-open';
	import ChevronLeft from '@lucide/svelte/icons/chevron-left';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import Clock3 from '@lucide/svelte/icons/clock-3';
	import Sparkles from '@lucide/svelte/icons/sparkles';
	import type { NewsCard } from '$lib/newsDashboard.js';
	import Bookmark from './Bookmark.svelte';
	import ArticleImage from './ArticleImage.svelte';

	let { items }: { items: NewsCard[] } = $props();
	const showSummary = getContext<(item: NewsCard) => void>('summary');
	let index = $state(0);
	const story = $derived(items[index] ?? items[0]);
	const teaser = $derived(
		story.summary.match(/^.{55,165}?[.!?](?=\s+\p{Lu}|$)/u)?.[0] ?? story.summary
	);
	const href = $derived(resolve('/article/[slug]', { slug: story.slug }));
	let start: Touch | undefined;
	function move(delta: number) {
		index = (index + delta + items.length) % items.length;
	}
	function swipe(event: TouchEvent) {
		if (!start) return;
		const end = event.changedTouches[0];
		const dx = end.clientX - start.clientX;
		if (Math.abs(dx) > Math.max(50, Math.abs(end.clientY - start.clientY) * 1.5))
			move(dx < 0 ? 1 : -1);
		start = undefined;
	}
</script>

<section
	class="hero shell relative isolate flex flex-col justify-center"
	aria-label="Fookuses"
	aria-roledescription="karussell"
	ontouchstart={(e) => (start = e.touches[0])}
	ontouchend={swipe}
>
	{#key story.id}
		<ArticleImage
			url={story.imageUrl}
			topic={story.topicSlug}
			class="backdrop absolute top-0 right-0 -z-20 h-full w-[79%]"
			eager
		/>
	{/key}
	<div class="veil absolute inset-0 -z-10"></div>
	<div class="copy">
		<div
			class="flex flex-wrap items-center gap-x-3 gap-y-1 text-[.84rem] font-medium text-slate-200"
		>
			<a
				href={resolve(`/topics?topic=${story.topicSlug}`)}
				class="rounded-md bg-blue-400/20 px-2.5 py-1 font-semibold text-[#a6cdff] hover:bg-blue-400/35"
			>
				{story.topic}
			</a>
			<span>{story.sourceName}</span>
			{#if story.publishedAt}<span class="size-1 rounded-full bg-white/50 max-[360px]:hidden"
				></span><time
					class="max-[360px]:hidden"
					datetime={story.publishedAt}
					title={story.publishedLabel}
				>
					{story.publishedLabel.split(' ').slice(0, 2).join(' ')}
				</time>{/if}
			<span class="size-1 rounded-full bg-white/50 max-sm:hidden"></span>
			<span class="inline-flex items-center gap-1.5 max-sm:hidden">
				<Clock3 size={15} />{story.readMinutes} min
			</span>
		</div>
		<h1
			aria-live="polite"
			aria-atomic="true"
			class="display-font mt-5 {story.title.length > 100 ? 'long' : ''}"
		>
			<a {href}>{story.title}</a>
		</h1>
		<p
			class="mt-4 line-clamp-4 max-w-[59ch] text-base leading-relaxed text-[#d3d7e0] md:line-clamp-2 lg:text-[1.07rem]"
		>
			{teaser}
		</p>
		<div class="mt-7 flex flex-wrap items-center gap-3">
			<a class="btn primary" {href}><BookOpen size={20} />Loe artiklit</a>
			{#if story.aiSummary}
				<button
					class="btn border border-white/10 backdrop-blur-md"
					onclick={() => showSummary(story)}
				>
					<Sparkles class="text-(--ai)" size={20} />AI kokkuvõte
				</button>
			{/if}
			{#key story.id}<Bookmark articleId={story.id} />{/key}
		</div>
	</div>
	{#if items.length > 1}
		<div class="controls flex items-center gap-2.5">
			<div class="mr-3 flex items-center">
				{#each items as item, i (item.id)}
					<button
						class="grid h-10 min-w-6 place-items-center px-1"
						aria-label={`Uudis ${i + 1}: ${item.title}`}
						aria-current={index === i ? 'true' : undefined}
						onclick={() => (index = i)}
					>
						<span
							class="h-[7px] rounded-full transition-all {index === i
								? 'w-6 bg-white'
								: 'w-[7px] bg-white/40 hover:bg-white/75'}"
						></span>
					</button>
				{/each}
			</div>
			<button
				class="icon-btn border border-white/20 backdrop-blur-md"
				aria-label="Eelmine põhiuudis"
				onclick={() => move(-1)}
			>
				<ChevronLeft size={22} />
			</button>
			<button
				class="icon-btn border border-white/20 backdrop-blur-md"
				aria-label="Järgmine põhiuudis"
				onclick={() => move(1)}
			>
				<ChevronRight size={22} />
			</button>
		</div>
	{/if}
</section>

<style>
	.hero {
		min-height: clamp(33rem, 40vw, 48rem);
		padding-block: 8.5rem 4.75rem;
	}
	.copy {
		width: min(55vw, 60rem);
	}
	h1 {
		font-size: clamp(2.3rem, 3.55vw, 4rem);
	}
	h1.long {
		font-size: clamp(2rem, 3vw, 3.4rem);
	}
	.controls {
		position: absolute;
		bottom: 4.85rem;
		right: var(--gutter);
	}
	.veil {
		background:
			linear-gradient(to top, var(--paper), transparent 31%),
			linear-gradient(
				to right,
				var(--paper) 21%,
				rgba(9, 11, 16, 0.91) 30%,
				rgba(9, 11, 16, 0.72) 51%,
				rgba(9, 11, 16, 0.12) 76%,
				transparent
			),
			linear-gradient(to bottom, #04071085, transparent 40%, #06091020 67%, #090b10ab);
	}
	.hero :global(.backdrop) {
		animation: reveal 0.4s ease-out;
	}
	@keyframes reveal {
		from {
			opacity: 0.55;
		}
	}
	@media (width < 1000px) {
		.copy {
			width: 70%;
		}
		.hero :global(.backdrop) {
			width: 100%;
		}
		.veil {
			background:
				linear-gradient(to top, var(--paper), transparent 40%),
				linear-gradient(to right, #090b10f5, #090b10af 55%, #090b1033);
		}
	}
	@media (width < 768px) {
		.hero {
			padding-block: clamp(15rem, 58vw, 22rem) 1.5rem;
		}
		.hero :global(.backdrop) {
			height: clamp(22rem, 84vw, 34rem);
		}
		.veil {
			background: linear-gradient(
				to bottom,
				#090b10b0 4rem,
				transparent 11rem,
				#090b10a8 clamp(15rem, 58vw, 22rem),
				var(--paper) clamp(22rem, 84vw, 34rem)
			);
		}
		.copy {
			width: 100%;
		}
		h1,
		h1.long {
			font-size: clamp(1.6rem, 7.3vw, 2.7rem);
			margin-top: 0.9rem;
		}
		.copy p {
			font-size: 0.94rem;
			line-height: 1.5;
			margin-top: 0.75rem;
		}
		.controls {
			position: static;
			justify-content: center;
			margin-top: 1rem;
		}
		.copy > div {
			gap: 0.5rem;
			font-size: 0.78rem;
		}
		.copy :global(.btn) {
			font-size: clamp(0.72rem, 3.3vw, 0.93rem);
			padding-inline: 3vw;
			gap: 0.4rem;
			min-height: 2.75rem;
		}
		.copy :global(.icon-btn) {
			width: 2.75rem;
			height: 2.75rem;
		}
		.copy :global(.btn svg) {
			width: 17px;
		}
	}
</style>
