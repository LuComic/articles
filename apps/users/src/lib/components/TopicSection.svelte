<script lang="ts">
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { getTopicBySlug, TOPIC_DEFINITIONS } from '$lib/topics.js';
	import AbstractImage from './AbstractImage.svelte';

	const topics = [
		{ label: 'Hiljutine', href: '/' as const },
		...TOPIC_DEFINITIONS.map(({ label, slug }) => ({
			label,
			href: `/topics?topic=${slug}` as const
		}))
	];
	const active = $derived(
		page.url.pathname === '/'
			? 'Hiljutine'
			: page.url.pathname === '/topics'
				? (getTopicBySlug(page.url.searchParams.get('topic'))?.label ?? null)
				: null
	);
</script>

<nav
	aria-label="Uudiste teemad"
	class="sticky top-0 z-10 flex overflow-x-auto border-b border-(--line) bg-(--paper)"
>
	{#each topics as topic (topic.href)}
		<a
			href={resolve(topic.href)}
			aria-current={active === topic.label ? 'page' : undefined}
			class="relative flex-1 px-4 py-2 text-center text-sm font-medium whitespace-nowrap transition-colors hover:bg-(--hover-gray) focus-visible:-outline-offset-2"
		>
			{#if active === topic.label}
				<AbstractImage topic={topic.label} columns={6} rows={2} class="absolute! inset-0" />
				<span class="relative rounded-sm bg-(--paper) px-2 py-0.5">{topic.label}</span>
			{:else}
				{topic.label}
			{/if}
		</a>
	{/each}
</nav>
