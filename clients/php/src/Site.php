<?php

declare(strict_types=1);

namespace Pressa;

/** The site and what it holds. Written by scripts/reference.ts. */
final readonly class Site
{
    public function __construct(
        /** @var string Name of the site. */
        public string $title,
        /** @var string Its short description. */
        public string $tagline,
        /** @var string Address of the front page. */
        public string $url,
        /** @var list<string> Codes of languages, the main one first. */
        public array $languages,
        /** @var list<ContentType> Types of content. */
        public array $types,
        /** @var list<Taxonomy> Ways of sorting content. */
        public array $taxonomies,
    ) {
    }

    /** @param array<string, mixed> $data */
    public static function from(array $data): self
    {
        return new self(
            title: $data['title'],
            tagline: $data['tagline'],
            url: $data['url'],
            languages: $data['languages'],
            types: array_map(ContentType::from(...), $data['types']),
            taxonomies: array_map(Taxonomy::from(...), $data['taxonomies']),
        );
    }
}
