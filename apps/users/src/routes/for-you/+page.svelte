<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import Bookmark from '$lib/components/Bookmark.svelte';
	import { sendEvent } from '$lib/userEvents.js';
	import type { PageProps } from './$types.js';

	let { data }: PageProps = $props();
	let selected = $derived([...data.profile.followedTopics]);
	let keywords = $derived(data.profile.followedKeywords.join(', '));
	let saving = $state(false);
	let message = $state('');
	let hidden = $state<number[]>([]);
	let dismissError = $state('');
	const items = $derived(data.items.filter((item) => !hidden.includes(item.id)));

	async function save(event: SubmitEvent) {
		event.preventDefault();
		saving = true;
		message = '';
		try {
			const response = await fetch(resolve('/api/preferences'), {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ followedTopics: selected, followedKeywords: keywords.split(',') })
			});
			if (!response.ok) throw new Error();
			await invalidateAll();
			message = 'Huvid salvestatud.';
		} catch {
			message = 'Huvide salvestamine ebaõnnestus. Proovi uuesti.';
		} finally {
			saving = false;
		}
	}

	async function dismiss(id: number) {
		dismissError = '';
		hidden.push(id);
		if (!(await sendEvent(id, 'dismiss'))) {
			hidden = hidden.filter((value) => value !== id);
			dismissError = 'Uudise peitmine ebaõnnestus. Proovi uuesti.';
		}
	}
</script>

<svelte:head><title>Sulle — Uudiste ülevaade</title></svelte:head>

<div class="mx-auto max-w-4xl py-7 md:py-10">
	<h1 class="display-font text-5xl md:text-6xl">Sulle</h1>
	<p class="mt-3 mb-7 text-lg text-(--muted)">
		Isikupärastatud avaliku sektori uudisvoog sinu huvide ja lugemisajaloo põhjal.
	</p>

	<details
		class="border-y border-(--line) bg-(--hover-gray) px-4 sm:px-6"
		open={!data.profile.followedTopics.length && !data.profile.followedKeywords.length}
	>
		<summary class="cursor-pointer py-4 font-semibold">Huvide seaded</summary>
		<form onsubmit={save} class="pb-5">
			<fieldset disabled={saving}>
				<legend class="mb-2 text-sm text-(--muted)">Vali teemad, mida soovid jälgida</legend>
				<div class="flex flex-wrap gap-2">
					{#each data.topics as topic (topic.slug)}
						<label class="cursor-pointer">
							<input
								type="checkbox"
								class="peer sr-only"
								value={topic.slug}
								bind:group={selected}
							/>
							<span
								class="block rounded-full border border-(--line) bg-(--paper) px-4 py-2 text-sm peer-checked:border-(--ink) peer-checked:bg-(--ink) peer-checked:text-(--paper) peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2"
							>
								{topic.label}
							</span>
						</label>
					{/each}
				</div>
				<label for="keywords" class="mt-5 mb-2 block text-sm">
					Märksõnad (kuni 15, eralda komadega)
				</label>
				<div class="flex flex-col gap-3 sm:flex-row">
					<input
						id="keywords"
						class="min-w-0 flex-1 rounded-sm border border-(--line) bg-(--paper) px-3 py-2"
						placeholder="taastuvenergia, Tartu, riigihanked"
						bind:value={keywords}
					/>
					<button
						class="cursor-pointer rounded-sm bg-(--ink) px-5 py-3 text-sm font-medium text-(--paper) disabled:opacity-60"
						type="submit"
					>
						{saving ? 'Salvestan…' : 'Salvesta huvid'}
					</button>
				</div>
			</fieldset>
			<p role="status" class="mt-2 text-sm empty:hidden">{message}</p>
		</form>
	</details>

	<p role="alert" class="mt-4 empty:hidden">{dismissError}</p>
	<ol class="divide-y divide-(--line)">
		{#each items as item (item.id)}
			<li class="py-7">
				<article>
					<div class="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-(--muted)">
						<a
							class="topic-tag text-(--ink) hover:underline"
							href={resolve(`/topics?topic=${item.topicSlug}`)}
						>
							{item.topic}
						</a>
						<span>{item.sourceName}</span>
						<span>{item.publishedLabel}</span>
					</div>
					<h2 class="display-font text-2xl leading-tight wrap-anywhere sm:text-3xl">
						<a
							class="hover:underline"
							href={resolve('/article/[slug]', { slug: item.slug })}
							onclick={() => void sendEvent(item.id, 'click')}
						>
							{item.title}
						</a>
					</h2>
					<p class="mt-2 max-w-[75ch] leading-relaxed wrap-anywhere">{item.summary}</p>
					<div
						class="mt-3 flex flex-wrap items-center justify-between gap-2 text-sm text-(--muted)"
					>
						<ul class="flex flex-wrap gap-2" aria-label="Soovituse põhjused">
							{#each item.reasons as reason (reason)}
								<li class="rounded-sm bg-(--hover-gray) px-2 py-1 text-xs">{reason}</li>
							{/each}
						</ul>
						<div class="flex items-center gap-5">
							<Bookmark articleId={item.id} bookmarked={item.bookmarked} />
							<button
								type="button"
								class="cursor-pointer py-2 hover:underline"
								onclick={() => dismiss(item.id)}
							>
								Peida
							</button>
						</div>
					</div>
				</article>
			</li>
		{:else}
			<li class="py-10">
				<h2 class="display-font text-2xl">Praegu pole siin uudiseid</h2>
				<p class="mt-2 text-(--muted)">
					Uued lood ilmuvad siia pärast avaldamist. Seni saad sirvida <a
						href={resolve('/topics')}
						class="underline"
					>
						kõiki teemasid
					</a>.
				</p>
			</li>
		{/each}
	</ol>
</div>
