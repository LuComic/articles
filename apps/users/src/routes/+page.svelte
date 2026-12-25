<script lang="ts">
	import { resolve } from '$app/paths';
	import ArticleImage from '$lib/components/ArticleImage.svelte';
	import type { PageProps } from './$types.js';

	let { data }: PageProps = $props();
</script>

<svelte:head><title>Uudiste ülevaade</title></svelte:head>

<header class="border-b border-(--line) py-7">
	<h1 class="display-font max-w-4xl text-4xl md:text-5xl">
		Avaliku sektori aktuaalsed ja usaldusväärsed uudised käeulatuses.
	</h1>
	<p class="mt-3 text-sm text-(--muted)">{data.totalArticles} artiklit</p>
</header>

{#if data.lead}
	<div class="grid gap-7 py-7 lg:grid-cols-[minmax(0,1fr)_minmax(14rem,25%)]">
		<section
			aria-label="Hiljutised uudised"
			class="grid content-start gap-x-5 gap-y-6 sm:grid-cols-2 lg:grid-cols-4"
		>
			<article class="border-b border-(--line) pb-5 sm:col-span-2 lg:row-span-2">
				<a href={resolve('/article/[slug]', { slug: data.lead.slug })} class="group block">
					<ArticleImage
						url={data.lead.imageUrl}
						topic={data.lead.topic}
						class="mb-3 aspect-[1.18]"
						eager
					/>
					<span class="topic-tag">{data.lead.topic}</span>
					<h2 class="display-font mt-2 mb-3 text-3xl group-hover:underline md:text-4xl">
						{data.lead.title}
					</h2>
				</a>
				<p class="text-(--muted)">{data.lead.summary}</p>
				<p class="mt-3 text-sm text-(--muted)">
					{data.lead.sourceName} · {data.lead.publishedLabel}
				</p>
			</article>

			{#each data.latest as item (item.slug)}
				<article class="border-b border-(--line) pb-5">
					<a href={resolve('/article/[slug]', { slug: item.slug })} class="group block">
						<ArticleImage url={item.imageUrl} topic={item.topic} class="mb-3 aspect-square" />
						<span class="topic-tag">{item.topic}</span>
						<h2 class="display-font mt-2 text-lg group-hover:underline">{item.title}</h2>
					</a>
					<p class="mt-2 text-sm text-(--muted)">
						{item.sourceName} · {item.readMinutes} min lugemist
					</p>
				</article>
			{/each}
		</section>

		{#if data.moreNews.length}
			<aside class="border-(--line) lg:border-l lg:pl-6">
				<h2 class="display-font text-2xl">Veel uudiseid</h2>
				{#each data.moreNews as item (item.slug)}
					<article class="border-b border-(--line) py-4">
						<a
							class="display-font block text-lg hover:underline"
							href={resolve('/article/[slug]', { slug: item.slug })}
						>
							{item.title}
						</a>
						<p class="mt-1 text-sm text-(--muted)">{item.sourceName}</p>
					</article>
				{/each}
			</aside>
		{/if}
	</div>
{:else}
	<p class="py-7 text-(--muted)">Uudiseid pole veel saadaval.</p>
{/if}
