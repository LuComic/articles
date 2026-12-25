<script lang="ts">
	import { resolve } from '$app/paths';
	import ArticleImage from '$lib/components/ArticleImage.svelte';
	import type { PageProps } from './$types.js';

	let { data }: PageProps = $props();
	const article = $derived(data.article);
	const topicHref = $derived(`/topics?topic=${article.topicSlug}` as const);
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

		<!-- eslint-disable-next-line svelte/no-at-html-tags -->
		<div class="article-prose">{@html data.bodyHtml}</div>

		<div class="mx-auto max-w-[70ch]">
			{#if article.tags.length}
				<ul aria-label="Märksõnad" class="mb-5 flex flex-wrap gap-2">
					{#each article.tags as tag, index (index)}
						<li class="topic-tag">{tag}</li>
					{/each}
				</ul>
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
