export function shouldSkipReplyWithoutMention(mentionOnly: boolean, mentioned: boolean): boolean {
    return mentionOnly && !mentioned;
}

const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function isBotMentioned(body: string, aliasList: string[]): boolean {
    const stripCodeFromCommentBody = (text: string): string => {
        let stripped = text.replace(/```[\s\S]*?```/g, "");
        stripped = stripped.replace(/`[^`]*`/g, "");
        return stripped;
    };

    const aliasListFiltered = aliasList.map((alias) => alias.trim()).filter((alias) => alias.length > 0);
    if (aliasListFiltered.length === 0) {
        return false;
    }

    const searchable = stripCodeFromCommentBody(body);
    const escaped = aliasListFiltered.map(escapeRegExp).join("|");
    const pattern = new RegExp(`(^|[^A-Za-z0-9._-])@(${escaped})(?=$|[^A-Za-z0-9_-])`, "i");
    return pattern.test(searchable);
}

/** True only when the whole comment is the trigger word, like `@proval review`. */
export function isReviewRequested(body: string, aliasList: string[]): boolean {
    const escaped = aliasList
        .map((alias) => alias.trim())
        .filter((alias) => alias.length > 0)
        .map(escapeRegExp)
        .join("|");
    if (!escaped) {
        return false;
    }
    return new RegExp(`^@(${escaped})\\s+review$`, "i").test(body.trim());
}
