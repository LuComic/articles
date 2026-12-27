<script lang="ts">
	import { resolve } from '$app/paths';
	import ChevronLeft from '@lucide/svelte/icons/chevron-left';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import Sparkles from '@lucide/svelte/icons/sparkles';
	import type { NewsCard } from '$lib/newsDashboard.js';
	import type { TopicSlug } from '$lib/topics.js';
	import StoryCard from './StoryCard.svelte';
	import BriefCard from './BriefCard.svelte';

	let {
		title,
		items,
		path,
		ai = false
	}: {
		title: string;
		items: NewsCard[];
		path?: '/latest' | '/ai' | `/topics?topic=${TopicSlug}`;
		ai?: boolean;
	} = $props();
	let rail = $state<HTMLUListElement>()!;
	let width = $state(0);
	let atStart = $state(true);
	let atEnd = $state(false);
	function measure() {
		atStart = rail.scrollLeft < 2;
		atEnd = rail.scrollLeft + rail.clientWidth >= rail.scrollWidth - 2;
	}
	$effect(() => {
		if (width && items.length) measure();
	});
	function scroll(direction: number) {
		const step =
			rail.children[1].getBoundingClientRect().left - rail.children[0].getBoundingClientRect().left;
		rail.scrollBy({ left: direction * Math.max(1, Math.round(width / step)) * step });
	}
</script>

{#if items.length}
	<section aria-label={title} class="min-w-0">
		<div class="mb-4 flex items-center justify-between gap-3">
			<h2 class="section-title flex items-center gap-2.5">
				{#if ai}<Sparkles class="text-(--ai)" size={24} />{/if}{title}
			</h2>
			<div class="flex items-center gap-2">
				{#if path}
					<a
						class="flex items-center gap-1 py-2 text-sm font-medium whitespace-nowrap text-(--muted) hover:text-white sm:mr-3"
						href={resolve(path)}
					>
						Vaata kõiki <ChevronRight size={16} />
					</a>
				{/if}
				{#if items.length > 1 && !(atStart && atEnd)}
					<button
						class="icon-btn size-9 disabled:opacity-40 max-sm:hidden"
						disabled={atStart}
						aria-label={`Eelmised – ${title}`}
						onclick={() => scroll(-1)}
					>
						<ChevronLeft size={19} />
					</button>
					<button
						class="icon-btn size-9 disabled:opacity-40 max-sm:hidden"
						disabled={atEnd}
						aria-label={`Järgmised – ${title}`}
						onclick={() => scroll(1)}
					>
						<ChevronRight size={19} />
					</button>
				{/if}
			</div>
		</div>
		<ul
			bind:this={rail}
			bind:clientWidth={width}
			onscroll={measure}
			class="{ai
				? 'ai'
				: ''} -m-1.5 grid snap-x snap-mandatory scroll-px-1.5 [scrollbar-width:none] grid-flow-col gap-(--gap) overflow-x-auto scroll-smooth p-1.5"
		>
			{#each items as item (item.id)}
				<li class="min-w-0 snap-start">
					{#if ai}<BriefCard {item} compact />{:else}<StoryCard {item} />{/if}
				</li>
			{/each}
		</ul>
	</section>
{/if}

<style>
	ul {
		--count: 4;
		grid-auto-columns: calc((100% + var(--gap)) / var(--count) - var(--gap));
	}
	ul.ai {
		--count: 3;
	}
	@media (width < 1100px) {
		ul {
			--count: 3;
		}
		ul.ai {
			--count: 2;
		}
	}
	@media (width < 820px) {
		ul {
			--count: 2;
		}
	}
	@media (width < 640px) {
		ul,
		ul.ai {
			grid-auto-columns: 83%;
			margin-right: calc(-1 * var(--gutter));
			padding-right: var(--gutter);
		}
	}
</style>
