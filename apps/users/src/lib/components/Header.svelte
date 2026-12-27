<script lang="ts">
	import { resolve, asset } from '$app/paths';
	import { page } from '$app/state';
	import Bookmark from '@lucide/svelte/icons/bookmark';
	import Search from '@lucide/svelte/icons/search';
	import Sparkles from '@lucide/svelte/icons/sparkles';

	const links = [
		['/', 'Esileht'],
		['/latest', 'Värsked'],
		['/topics', 'Teemad'],
		['/for-you', 'Sulle'],
		['/ai', 'AI ülevaade']
	] as const;
	const home = $derived(page.route.id === '/');
</script>

<header
	class="shell relative z-10 flex flex-wrap items-center justify-between gap-x-6 text-[.93rem] font-medium md:h-21 md:flex-nowrap lg:gap-x-14 {home
		? 'overlay'
		: ''}"
>
	<a
		href={resolve('/')}
		class="flex h-15 items-center gap-2 text-[1.4rem] font-bold tracking-[-.05em] lg:text-[1.6rem]"
		aria-label="Ülevaade – esileht"
	>
		<img src={asset('favicon.svg')} alt="" class="w-8 translate-y-0.5 sm:w-10" />Ülevaade
	</a>
	<nav
		aria-label="Peamenüü"
		class="order-3 flex w-full items-center justify-between gap-1 text-[clamp(.72rem,3.3vw,.94rem)] md:order-none md:w-auto md:flex-1 md:justify-start md:gap-6 lg:gap-9"
	>
		{#each links as [path, label] (path)}
			<a
				href={resolve(path)}
				aria-current={page.route.id === path ? 'page' : undefined}
				class="relative flex items-center gap-1.5 py-3 text-white/80 transition hover:text-white aria-[current=page]:text-white"
			>
				{#if path === '/ai'}<Sparkles size={17} class="text-(--ai) max-[380px]:hidden" />{/if}
				{label}
			</a>
		{/each}
	</nav>
	<div class="flex items-center gap-3 sm:gap-5">
		<a
			href={resolve('/search')}
			aria-label="Otsi"
			title="Otsi"
			class="grid size-10 place-items-center rounded-full hover:bg-white/10"
			aria-current={page.route.id === '/search' ? 'page' : undefined}
		>
			<Search size={22} />
		</a>
		<span class="h-5 w-px bg-white/25"></span>
		<a
			href={resolve('/saved')}
			aria-label="Salvestatud"
			title="Salvestatud"
			class="flex min-h-10 min-w-9 items-center justify-center gap-2 hover:text-(--accent) aria-[current=page]:text-(--accent)"
			aria-current={page.route.id === '/saved' ? 'page' : undefined}
		>
			<Bookmark size={21} /><span class="max-lg:hidden">Salvestatud</span>
		</a>
	</div>
</header>

<style>
	.overlay {
		position: absolute;
		inset: 0 0 auto;
		background: linear-gradient(#060811be, transparent);
	}
	nav a[aria-current]::after {
		content: '';
		position: absolute;
		inset: auto 0 2px;
		height: 2.5px;
		background: var(--accent);
		border-radius: 2rem;
	}
</style>
