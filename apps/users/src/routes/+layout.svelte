<script lang="ts">
	import { resolve } from '$app/paths';
	import './layout.css';
	import Header from '$lib/components/Header.svelte';
	import TopicSection from '$lib/components/TopicSection.svelte';

	const { children } = $props();
</script>

<div class="dashboard min-h-screen bg-(--paper) text-(--ink)">
	<div class="mx-auto flex min-h-screen w-full max-w-7xl flex-col px-4 py-5 sm:px-6 lg:px-8">
		<Header />
		<TopicSection />
		<main class="flex-1">
			{@render children()}
		</main>
		<footer
			class="mt-10 flex flex-wrap items-center justify-between gap-3 border-t border-(--line) py-5 text-sm text-(--muted)"
		>
			<a href={resolve('/')} class="display-font text-base text-(--ink) hover:underline">
				Uudiste ülevaade
			</a>
			<nav aria-label="Jalus" class="flex gap-4">
				<a href={resolve('/topics')} class="hover:underline">Teemad</a>
				<a href={resolve('/for-you')} class="hover:underline">Sulle</a>
			</nav>
		</footer>
	</div>
</div>
