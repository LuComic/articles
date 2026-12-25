<script lang="ts">
	import { resolve } from '$app/paths';
	import SearchForm from '$lib/components/SearchForm.svelte';
	import type { PageProps } from './$types.js';

	let { data }: PageProps = $props();
</script>

<svelte:head><title>Uudiste otsing — Uudiste ülevaade</title></svelte:head>

<section class="mx-auto max-w-3xl py-8 md:py-12">
	<h1 class="display-font mb-5 text-4xl md:text-5xl">Uudiste otsing</h1>
	<SearchForm query={data.query} label="Uudiste otsing" />

	{#if !data.query}
		<p class="mt-5 text-(--muted)">
			Otsida saad {data.totalArticles} artikli seast. Sisesta märksõna, teema või allika nimi.
		</p>
	{:else}
		<p class="mt-5 border-b border-(--line) pb-4 text-(--muted)">
			Päringule „{data.query}“ leiti {data.results.length}
			{data.results.length === 1 ? 'tulemus' : 'tulemust'}.
		</p>
		{#if data.results.length}
			<ul>
				{#each data.results as item (item.slug)}
					<li class="border-b border-(--line)">
						<a
							href={resolve('/article/[slug]', { slug: item.slug })}
							class="group block py-4 transition-colors hover:bg-(--hover-gray)"
						>
							<p class="text-sm text-(--muted)">
								{item.topic} · {item.sourceName} · {item.publishedLabel}
							</p>
							<h2 class="display-font mt-1 text-xl group-hover:underline">{item.title}</h2>
							<p class="mt-2 text-sm leading-relaxed text-(--muted)">{item.summary}</p>
						</a>
					</li>
				{/each}
			</ul>
		{:else}
			<p class="mt-5 text-(--muted)">Proovi lühemat märksõna või otsi allika nime järgi.</p>
		{/if}
	{/if}
</section>
