<?php

declare(strict_types=1);

namespace Pressa;

/** Properties of a term to create or change. Those left out stay as they are. Written by scripts/reference.ts. */
final readonly class TermInput
{
    public function __construct(
        /** @var string|null Name; needed for a new term. */
        public ?string $name,
        /** @var string|null Part of the address. */
        public ?string $slug,
        /** @var string|null Description. */
        public ?string $description,
        /** @var int|null Number of the parent, where terms form a tree. */
        public ?int $parent,
        /** @var string|null Code of the language. */
        public ?string $language,
        /** @var int|null Number of the term it translates. */
        public ?int $translates,
    ) {
    }

    /** @param array<string, mixed> $data */
    public static function from(array $data): self
    {
        return new self(
            name: $data['name'] ?? null,
            slug: $data['slug'] ?? null,
            description: $data['description'] ?? null,
            parent: $data['parent'] ?? null,
            language: $data['language'] ?? null,
            translates: $data['translates'] ?? null,
        );
    }
}
