<script lang="ts">
	import { resolve } from '$app/paths';
	import { page } from '$app/state';

	const heading = $derived(page.status === 404 ? 'Lehte ei leitud' : 'Midagi läks valesti');
</script>

<svelte:head><title>{heading} — Uudiste ülevaade</title></svelte:head>

<section class="mx-auto max-w-3xl py-12 md:py-20">
	<p class="mb-2 text-sm text-(--muted)">{page.status}</p>
	<h1 class="display-font text-4xl md:text-5xl">{heading}</h1>
	<p class="mt-4 text-(--muted)">
		{page.status === 404
			? 'Soovitud leht võib olla eemaldatud või selle aadress on muutunud.'
			: 'Lehte ei õnnestunud laadida. Proovi mõne aja pärast uuesti.'}
	</p>
	<a href={resolve('/')} class="mt-6 inline-block underline underline-offset-4">← Esilehele</a>
</section>
