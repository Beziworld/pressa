<?php

declare(strict_types=1);

namespace Pressa;

/** A new comment, signed with the account of the key. Written by scripts/reference.ts. */
final readonly class CommentInput
{
    public function __construct(
        /** @var int Number of the entry. */
        public int $entry,
        /** @var string Plain text. */
        public string $content,
        /** @var int|null Number of the comment it answers. */
        public ?int $parent,
    ) {
    }

    /** @param array<string, mixed> $data */
    public static function from(array $data): self
    {
        return new self(
            entry: $data['entry'],
            content: $data['content'],
            parent: $data['parent'] ?? null,
        );
    }
}
