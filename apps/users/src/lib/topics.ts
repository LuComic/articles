export type TopicSlug = 'valitsus' | 'rahandus' | 'majandus' | 'kliima' | 'turvalisus' | 'andmed';

export type TopicDefinition = {
	slug: TopicSlug;
	label: string;
	description: string;
};

export const TOPIC_DEFINITIONS: readonly TopicDefinition[] = [
	{
		slug: 'valitsus',
		label: 'Valitsus',
		description: 'Riigivalitsemine, õigusloome, strateegiad ja avalikud otsused.'
	},
	{
		slug: 'rahandus',
		label: 'Rahandus',
		description: 'Riigieelarve, keskpank, maksupoliitika ja finantsturg.'
	},
	{
		slug: 'majandus',
		label: 'Majandus',
		description: 'Ettevõtlus, tööturg, konkurents, eksport ja taristu.'
	},
	{
		slug: 'kliima',
		label: 'Kliima',
		description: 'Energeetika, varustuskindlus, keskkond ja liikuvus.'
	},
	{
		slug: 'turvalisus',
		label: 'Turvalisus',
		description: 'Riigikaitse, sisejulgeolek, järelevalve ja kriisivalmidus.'
	},
	{
		slug: 'andmed',
		label: 'Andmed',
		description: 'Statistika, uuringud, arenguseire ja digiriigi areng.'
	}
] as const;

export const TOPIC_BY_SLUG: Record<string, TopicDefinition> = Object.fromEntries(
	TOPIC_DEFINITIONS.map((topic) => [topic.slug, topic])
);

export function getTopicBySlug(slug: string | null | undefined): TopicDefinition | null {
	if (!slug) return null;
	return TOPIC_BY_SLUG[slug.toLocaleLowerCase('et-EE')] ?? null;
}

export function classifyTopic(input: {
	sourceName?: string | null;
	sourceDomain?: string | null;
	title?: string | null;
	lead?: string | null;
	tags?: string[];
}): TopicDefinition {
	const domain = (input.sourceDomain ?? '').toLocaleLowerCase('et-EE');
	const source = (input.sourceName ?? '').toLocaleLowerCase('et-EE');
	const text = [source, domain, input.title ?? '', input.lead ?? '', ...(input.tags ?? [])]
		.join(' ')
		.toLocaleLowerCase('et-EE');

	// Strong content/domain signals first
	if (
		includesAny(text, [
			'riigikaitse',
			'kaitsevägi',
			'kaitsevõime',
			'politsei',
			'pääste',
			'kübertur',
			'julgeolek',
			'turvalisus',
			'häirekeskus',
			'kriis'
		]) ||
		includesAny(domain, ['politsei.ee', 'kaitseministeerium.ee', 'ria.ee', 'rescue.ee'])
	) {
		return TOPIC_BY_SLUG.turvalisus;
	}

	if (
		includesAny(text, [
			'kliima',
			'keskkon',
			'energia',
			'elektrivõrk',
			'varustuskindlus',
			'taastuv',
			'rattastrateegia',
			'heitmed',
			'elering',
			'alexela'
		]) ||
		includesAny(domain, ['elering.ee', 'alexela.ee', 'kliimaministeerium.ee', 'envir.ee'])
	) {
		return TOPIC_BY_SLUG.kliima;
	}

	if (
		includesAny(domain, [
			'eestipank.ee',
			'fin.ee',
			'emta.ee',
			'fi.ee',
			'pangaliit.ee',
			'seb.ee',
			'cooppank.ee',
			'wise.com',
			'lhv.ee',
			'swedbank.ee'
		]) ||
		includesAny(text, [
			'rahandus',
			'eelarve',
			'maksu',
			'tolli',
			'pank',
			'finants',
			'laen',
			'intress',
			'inflatsioon',
			'sularaha',
			'rahasaht'
		])
	) {
		return TOPIC_BY_SLUG.rahandus;
	}

	if (
		includesAny(domain, ['stat.ee', 'arenguseire.ee', 'ki.ee', 'rik.ee']) ||
		includesAny(text, [
			'statistika',
			'andmeanalüüt',
			'arenguseire',
			'konjunktuur',
			'andmed',
			'digiriik',
			'tehisaru',
			'uuring'
		])
	) {
		return TOPIC_BY_SLUG.andmed;
	}

	if (
		includesAny(domain, [
			'valitsus.ee',
			'riigikogu.ee',
			'riigikontroll.ee',
			'tallinn.ee',
			'tartu.ee',
			'oiguskantsler.ee'
		]) ||
		includesAny(text, [
			'valitsus',
			'koalitsioon',
			'riigikogu',
			'riigikontroll',
			'ministeerium',
			'seadus',
			'omavalitsus'
		])
	) {
		return TOPIC_BY_SLUG.valitsus;
	}

	if (
		includesAny(domain, [
			'mkm.ee',
			'eis.ee',
			'nasdaqbaltic.com',
			'konkurentsiamet.ee',
			'koda.ee',
			'employers.ee',
			'infortar.ee',
			'evr.ee',
			'tkmgrupp.ee',
			'harjuelekter.com',
			'bolt.eu',
			'omniva.ee'
		]) ||
		includesAny(text, [
			'majandus',
			'ettevõtlus',
			'konkurents',
			'tööandja',
			'börs',
			'investor',
			'turism',
			'transport',
			'logistika',
			'tööstus'
		])
	) {
		return TOPIC_BY_SLUG.majandus;
	}

	return TOPIC_BY_SLUG.valitsus;
}

function includesAny(haystack: string, needles: string[]): boolean {
	return needles.some((needle) => haystack.includes(needle));
}
