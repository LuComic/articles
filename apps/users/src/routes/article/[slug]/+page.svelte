<script lang="ts">
	import { SvelteMap } from 'svelte/reactivity';
	import { resolve } from '$app/paths';
	import Bookmark from '$lib/components/Bookmark.svelte';
	import { sendEvent } from '$lib/userEvents.js';
	import ArticleImage from '$lib/components/ArticleImage.svelte';
	import Shelf from '$lib/components/Shelf.svelte';
	import Keywords from '$lib/components/Keywords.svelte';
	import ArrowUpRight from '@lucide/svelte/icons/arrow-up-right';
	import Sparkles from '@lucide/svelte/icons/sparkles';
	import ArrowLeft from '@lucide/svelte/icons/arrow-left';
	import Clock3 from '@lucide/svelte/icons/clock-3';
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

<div class="shell pt-7">
	<article>
		<header class="mx-auto max-w-[64rem]">
			<div class="mb-6 flex items-center justify-between gap-3">
				<a
					href={resolve('/')}
					class="inline-flex items-center gap-2 text-sm text-(--muted) hover:text-white"
				>
					<ArrowLeft size={17} />Esilehele
				</a>
				<a href={resolve(topicHref)} class="chip text-(--accent)">{article.topic}</a>
			</div>
			<h1 class="page-title text-pretty">{article.title}</h1>
			<div class="mt-6 mb-7 flex flex-wrap items-center justify-between gap-4">
				<ul class="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-(--muted)">
					<li class="font-semibold text-white">{article.sourceName}</li>
					{#if article.author}<li>{article.author}</li>{/if}
					<li>{article.publishedLabel}</li>
					<li class="flex items-center gap-1">
						<Clock3 size={15} />{article.readMinutes} min lugemist
					</li>
				</ul>
				<div class="flex items-center gap-3">
					<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -->
					<a href={article.url} target="_blank" rel="noopener noreferrer" class="btn text-sm">
						Algallikas<ArrowUpRight size={17} />
					</a>
					<Bookmark articleId={article.id} />
				</div>
			</div>
			{#if article.imageUrl}
				<ArticleImage
					url={article.imageUrl}
					topic={article.topicSlug}
					class="aspect-[1.9] max-h-[30rem] w-full rounded-2xl"
					eager
				/>
			{/if}
		</header>

		<div class="mx-auto mt-8 max-w-[68ch] text-[clamp(1rem,1.35vw,1.14rem)]">
			{#if article.aiSummary || entities.length}
				<aside class="mb-8 rounded-2xl bg-linear-to-br from-[#24243c] to-[#151720] p-5 sm:p-7">
					{#if article.aiSummary}
						<h2 class="mb-3 flex items-center gap-2 text-base font-semibold text-(--ai)">
							<Sparkles size={19} />AI kokkuvõte
						</h2>
						<p class="leading-relaxed wrap-anywhere">{article.aiSummary}</p>
					{/if}
					{#if entities.length}
						<details class="mt-4 text-sm">
							<summary class="py-2 font-medium text-(--ai)">Loos mainitud</summary>
							<dl class="mt-2 space-y-3">
								{#each entities as group (group.label)}
									<div>
										<dt class="mb-1 text-(--muted)">{group.label}</dt>
										<dd class="flex flex-wrap gap-x-3 gap-y-1">
											{#each group.values as value, index (index)}
												<a
													class="wrap-anywhere hover:underline"
													href={resolve(`/search?q=${encodeURIComponent(value)}`)}
												>
													{value}
												</a>
											{/each}
										</dd>
									</div>
								{/each}
							</dl>
						</details>
					{/if}
				</aside>
			{/if}
			{#if article.lead}
				<p class="text-xl leading-relaxed font-medium wrap-anywhere sm:text-2xl">{article.lead}</p>
			{/if}
			<!-- eslint-disable-next-line svelte/no-at-html-tags -->
			<div class="article-prose">{@html data.bodyHtml}</div>
			<Keywords words={keywords} />
			<footer class="mt-8 border-t border-(--line) pt-5 text-base">
				<span class="text-(--muted)">Algallikas</span>
				<!-- eslint-disable svelte/no-navigation-without-resolve -->
				<a
					href={article.url}
					target="_blank"
					rel="noopener noreferrer"
					class="ml-2 inline-flex items-center gap-1 hover:underline"
				>
					{article.sourceName}<ArrowUpRight size={17} />
				</a>
				<!-- eslint-enable svelte/no-navigation-without-resolve -->
			</footer>
		</div>
	</article>
	<div class="mt-16 space-y-12">
		<Shelf title="Sama sündmus teistes lugudes" items={data.clusterSiblings} />
		<Shelf title="Seotud uudised" items={data.related} />
	</div>
</div>
