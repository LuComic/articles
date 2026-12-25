<script lang="ts">
	import { resolve } from '$app/paths';
	import AbstractBanner from './AbstractBanner.svelte';
	import { TOPIC_DEFINITIONS } from '$lib/topics.js';

	let { topicCounts }: { topicCounts?: Record<string, number> } = $props();
</script>

<h1 class="display-font my-6 text-4xl md:text-5xl">Teemad</h1>
<ul class="grid gap-x-6 gap-y-8 sm:grid-cols-2 lg:grid-cols-3">
	{#each TOPIC_DEFINITIONS as topic (topic.slug)}
		<li class="border-b border-(--line)">
			<a
				href={resolve(`/topics?topic=${topic.slug}`)}
				class="block rounded-sm transition-colors hover:bg-(--hover-gray)"
			>
				<AbstractBanner topic={topic.label} />
				<p class="px-2 pt-3 text-(--muted)">{topic.description}</p>
				<p class="px-2 pt-2 pb-4 text-sm font-medium">{topicCounts?.[topic.slug] ?? 0} artiklit</p>
			</a>
		</li>
	{/each}
</ul>
