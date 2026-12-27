<script lang="ts">
	import { SvelteMap } from 'svelte/reactivity';
	import { resolve } from '$app/paths';
	import Bookmark from '$lib/components/Bookmark.svelte';
	import { sendEvent } from '$lib/userEvents.js';
	import ArticleImage from '$lib/components/ArticleImage.svelte';
	import type { PageProps } from './$types.js';

	let { data }: PageProps = $props();
	const article = $derived(data.article);
	const topicHref = $derived(`/topics?topic=${article.topicSlug}` as const);
	const keywords = $derived.by(() => {
		const unique = new SvelteMap<string, string>();
		for (const tag of [...article.tags, ...article.keywords]) {
			const label = tag.trim();
			const key = label.toLocaleLowerCase('et');
			if (label && !unique.has(key)) unique.set(key, label);
		}
		return [...unique.values()];
	});
	const entities = $derived(
		[
			{ label: 'Organisatsioonid', values: article.entities.organizations },
			{ label: 'Asukohad', values: article.entities.locations },
			{ label: 'Õigusaktid', values: article.entities.laws },
			{ label: 'Inimesed', values: article.entities.people }
		].filter((group) => group.values.length)
	);

	$effect(() => {
		const id = article.id;
		const timer = setTimeout(() => void sendEvent(id, 'read', { dwellSeconds: 15 }), 15000);
		return () => clearTimeout(timer);
	});
</script>

<svelte:head><title>{article.title} — Uudiste ülevaade</title></svelte:head>

<div class="mx-auto max-w-4xl py-6 md:py-10">
	<nav
		aria-label="Artikli navigeerimine"
		class="mb-8 flex flex-wrap justify-between gap-3 text-sm text-(--muted)"
	>
		<a href={resolve('/')} class="hover:underline">← Esilehele</a>
		<a href={resolve(topicHref)} class="hover:underline">Teema: {article.topic}</a>
	</nav>

	<article>
		<header class="mb-6">
			<a href={resolve(topicHref)} class="topic-tag hover:underline">{article.topic}</a>
			<h1 class="display-font mt-3 text-4xl leading-tight wrap-break-word md:text-5xl lg:text-6xl">
				{article.title}
			</h1>
			{#if article.lead}
				<p class="mt-4 max-w-[65ch] text-lg leading-relaxed text-(--muted) md:text-xl">
					{article.lead}
				</p>
			{/if}
			<div
				class="mt-5 flex flex-wrap items-baseline justify-between gap-x-5 gap-y-2 border-t border-(--line) pt-3 text-sm text-(--muted)"
			>
				<ul class="flex flex-wrap gap-x-4 gap-y-1">
					<li class="font-medium text-(--ink)">{article.sourceName}</li>
					{#if article.author}<li>{article.author}</li>{/if}
					<li>{article.publishedLabel}</li>
					<li>{article.readMinutes} min lugemist</li>
				</ul>
				{#key article.id}
					<Bookmark articleId={article.id} bookmarked={data.isBookmarked} />
				{/key}
				<!-- eslint-disable svelte/no-navigation-without-resolve -->
				<a
					href={article.url}
					target="_blank"
					rel="noopener noreferrer"
					class="underline underline-offset-4"
				>
					Algallikas ↗
				</a>
				<!-- eslint-enable svelte/no-navigation-without-resolve -->
			</div>
		</header>

		<ArticleImage
			url={article.imageUrl}
			topic={article.topic}
			class="aspect-video max-h-112"
			eager
		/>

		{#if article.aiSummary}
			<aside
				class="mx-auto mt-7 max-w-[70ch] border-l-2 border-(--line) bg-(--hover-gray) px-5 py-4"
			>
				<h2 class="mb-1 text-sm font-semibold text-(--muted)">AI kokkuvõte</h2>
				<p class="leading-relaxed">{article.aiSummary}</p>
			</aside>
		{/if}

		<!-- eslint-disable-next-line svelte/no-at-html-tags -->
		<div class="article-prose">{@html data.bodyHtml}</div>

		<div class="mx-auto max-w-[70ch]">
			{#if keywords.length}
				<ul aria-label="Märksõnad" class="mb-5 flex flex-wrap gap-2">
					{#each keywords as tag (tag)}
						<li class="topic-tag">{tag}</li>
					{/each}
				</ul>
			{/if}
			{#if entities.length}
				<dl class="mb-6 space-y-2 text-sm leading-relaxed">
					{#each entities as group (group.label)}
						<div class="grid gap-x-4 sm:grid-cols-[10rem_1fr]">
							<dt class="font-medium text-(--muted)">{group.label}</dt>
							<dd class="wrap-anywhere">{group.values.join(', ')}</dd>
						</div>
					{/each}
				</dl>
			{/if}
			<footer class="rounded-sm bg-(--hover-gray) p-4 text-sm">
				<p class="font-medium">Algallikas</p>
				<!-- eslint-disable svelte/no-navigation-without-resolve -->
				<a
					href={article.url}
					target="_blank"
					rel="noopener noreferrer"
					class="mt-1 inline-block underline underline-offset-4"
				>
					{article.sourceName} ↗
				</a>
				<!-- eslint-enable svelte/no-navigation-without-resolve -->
			</footer>
		</div>
	</article>

	{#if data.clusterSiblings.length}
		<section class="mt-10 border-t border-(--line) pt-6">
			<h2 class="display-font mb-2 text-3xl">Samal teemal teistest allikatest</h2>
			<ul class="divide-y divide-(--line)">
				{#each data.clusterSiblings as item (item.id)}
					<li class="py-4">
						<p class="mb-1 text-sm text-(--muted)">{item.sourceName} · {item.publishedLabel}</p>
						<a
							class="display-font text-xl hover:underline"
							href={resolve('/article/[slug]', { slug: item.slug })}
						>
							{item.title}
						</a>
					</li>
				{/each}
			</ul>
		</section>
	{/if}

	{#if data.related.length}
		<section class="mt-10 border-t border-(--line) pt-6">
			<h2 class="display-font mb-4 text-3xl">Loe lisaks</h2>
			<ul class="grid gap-x-5 gap-y-6 sm:grid-cols-2 lg:grid-cols-4">
				{#each data.related as item (item.slug)}
					<li class="border-b border-(--line) pb-3">
						<a href={resolve('/article/[slug]', { slug: item.slug })} class="group block">
							<ArticleImage url={item.imageUrl} topic={item.topic} class="mb-3 aspect-video" />
							<p class="mb-1 text-sm text-(--muted)">{item.topic}</p>
							<h3 class="display-font text-lg group-hover:underline">{item.title}</h3>
						</a>
					</li>
				{/each}
			</ul>
		</section>
	{/if}
</div>
