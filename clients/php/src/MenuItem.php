<?php

declare(strict_types=1);

namespace Pressa;

/** A line of a menu. It belongs to the nearest line above with a smaller depth. Written by scripts/reference.ts. */
final readonly class MenuItem
{
    public function __construct(
        /** @var string `post`, `term` or `url`. */
        public string $kind,
        /** @var int|null Number of the entry or the term. */
        public ?int $ref,
        /** @var string|null Address, for the kind `url`. */
        public ?string $url,
        /** @var string|null Text; when empty, the title of the entry or the name of the term. */
        public ?string $label,
        /** @var bool|null Whether it opens in a new tab. */
        public ?bool $blank,
        /** @var int|null Level from 0 to 3. */
        public ?int $depth,
        /** @var bool|null Whether lines below open as a wide panel with columns. */
        public ?bool $wide,
        /** @var int|null Number of a picture. */
        public ?int $image,
        /** @var string|null A sentence under the text. */
        public ?string $text,
        /** @var string|null `guests`, `members` or empty for everybody. It holds for the lines below as well. */
        public ?string $who,
    ) {
    }

    /** @param array<string, mixed> $data */
    public static function from(array $data): self
    {
        return new self(
            kind: $data['kind'],
            ref: $data['ref'] ?? null,
            url: $data['url'] ?? null,
            label: $data['label'] ?? null,
            blank: $data['blank'] ?? null,
            depth: $data['depth'] ?? null,
            wide: $data['wide'] ?? null,
            image: $data['image'] ?? null,
            text: $data['text'] ?? null,
            who: $data['who'] ?? null,
        );
    }
}
