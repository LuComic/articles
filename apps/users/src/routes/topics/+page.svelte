<script lang="ts">
	import { resolve } from '$app/paths';
	import AbstractBanner from '$lib/components/AbstractBanner.svelte';
	import ArticleImage from '$lib/components/ArticleImage.svelte';
	import TopicList from '$lib/components/TopicList.svelte';
	import type { PageProps } from './$types.js';

	let { data }: PageProps = $props();
</script>

<svelte:head><title>{data.topic?.label ?? 'Teemad'} — Uudiste ülevaade</title></svelte:head>

{#if data.topic === null}
	<TopicList topicCounts={data.topicCounts} />
{:else}
	<header class="border-b border-(--line) py-5">
		<AbstractBanner topic={data.topic.label} heading />
		<p class="mt-4 text-(--muted)">{data.topic.description}</p>
		<p class="mt-2 text-sm font-medium">{data.topicCounts[data.topic.slug] ?? 0} artiklit</p>
	</header>

	{#if data.articles.length}
		<ul>
			{#each data.articles as article (article.slug)}
				<li class="border-b border-(--line)">
					<a
						href={resolve('/article/[slug]', { slug: article.slug })}
						class="group grid grid-cols-[5rem_minmax(0,1fr)] items-start gap-3 py-4 transition-colors hover:bg-(--hover-gray) sm:grid-cols-[10rem_minmax(0,1fr)] sm:gap-5"
					>
						<ArticleImage url={article.imageUrl} topic={article.topic} class="aspect-[4/3]" />
						<div>
							<p class="text-sm text-(--muted)">{article.sourceName}</p>
							<h2 class="display-font mt-1 text-xl group-hover:underline">{article.title}</h2>
							<p class="mt-2 text-sm leading-relaxed text-(--muted)">{article.summary}</p>
							<p class="mt-2 text-sm text-(--muted)">
								{article.publishedLabel} · {article.readMinutes} min lugemist
							</p>
						</div>
					</a>
				</li>
			{/each}
		</ul>
	{:else}
		<p class="py-6 text-(--muted)">Selle teema kohta pole veel uudiseid.</p>
	{/if}
{/if}
