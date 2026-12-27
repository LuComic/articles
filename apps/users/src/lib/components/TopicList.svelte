<script lang="ts">
	import { resolve } from '$app/paths';
	import { TOPIC_DEFINITIONS } from '$lib/topics.js';
	import ArticleImage from './ArticleImage.svelte';
	let {
		topicCounts = {},
		compact = false
	}: { topicCounts?: Record<string, number>; compact?: boolean } = $props();
</script>

<ul class="grid grid-cols-2 gap-(--gap) md:grid-cols-3 {compact ? 'lg:grid-cols-6' : ''}">
	{#each TOPIC_DEFINITIONS as topic (topic.slug)}
		<li>
			<a href={resolve(`/topics?topic=${topic.slug}`)} class="group block">
				<div
					class="relative isolate overflow-hidden rounded-xl {compact
						? 'aspect-[1.4]'
						: 'aspect-[1.7]'}"
				>
					<ArticleImage
						url={null}
						topic={topic.slug}
						class="absolute inset-0 -z-10 transition duration-300 group-hover:scale-110"
					/>
					<h2
						class="absolute inset-x-0 bottom-0 bg-linear-to-t from-black/75 pt-8 pb-3 text-center font-semibold tracking-tight sm:pb-4 {compact
							? 'text-lg'
							: 'text-lg sm:text-2xl'}"
					>
						{topic.label}
					</h2>
				</div>
				{#if !compact}
					<p class="mt-4 text-sm leading-relaxed text-slate-300 sm:text-base">
						{topic.description}
					</p>
					<p class="mt-2 mb-4 text-sm text-(--muted)">{topicCounts[topic.slug] ?? 0} artiklit</p>
				{/if}
			</a>
		</li>
	{/each}
</ul>
