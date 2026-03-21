/*
    This file is for utilities relating to the validation/checking/correction of various parts of the code.
        Such as: Arguments, Parameters, Passages, and so on.
    Adapted from sugarcube-2/validation.ts for Spindle story format.
    Key change: varTestRegexp includes @ sigil for local variables.
*/

import { Passage } from "../passage";
import _ from "lodash";

export const notSpaceRegex: RegExp = /\S/;
export const spaceRegex: RegExp = /\s/;
export const settingsSetupAccessRegexp: RegExp = /^(?:settings|setup)[.[]/;
export const varTestRegexp: RegExp = /^[$_@][$A-Z_a-z][$0-9A-Z_a-z]*/;


export class Warning {
    readonly message: string;

    constructor(message: string) {
        this.message = message;
    }
}

/**
 * Information about the state, used for verifying some parts of the arguments and parameters.
 */
export interface StateInfo {
    passages: Passage[],
}

/**
 * An interface for data which could have evaluatable data within it, but might not!
 */
export interface Evaluatable<T, B> {
	original: B,
	isEvaluated: boolean,
	value?: T
}


export function isArrayEqual<T>(left?: T[], right?: T[]): boolean {
    if (left === right) {
        return true;
    } else if (left === undefined || right === undefined) {
        return false;
    } else if (left.length !== right.length) {
        return false;
    }

    for (let i = 0; i < left.length; i++) {
        if (left[i] !== right[i]) {
            return false;
        }
    }
    return true;
}

export function isArraySimpleObjectsEqual(left?: Record<string, any>[], right?: Record<string, any>[]): boolean {
    if (left === right) {
        return true;
    } else if (left === undefined || right === undefined) {
        return false;
    } else if (left.length !== right.length) {
        return false;
    }

    for (let i = 0; i < left.length; i++) {
        if (!isObjectSimpleEqual(left[i], right[i])) {
            return false;
        }
    }
    return true;
}

export function isObjectSimpleEqual(left?: Record<string, any>, right?: Record<string, any>): boolean {
    return _.isEqual(left, right);
}


/**
 * Tries getting the evaluated value of a passage name.
 */
export function evalPassageId(validPassages: Passage[], passageName: string, allowBasicBareword: boolean = false): Evaluatable<string, string> {
	if (passageName === "null" || validPassages.find(passage => passage.name === passageName)) {
		return {
			original: passageName,
			isEvaluated: true,
			value: passageName,
		}
	}

	return evaluateString(passageName, allowBasicBareword);
}


/**
 * Tries evaluating basic strings.
 */
export function evaluateString(code: string, allowBasicBareword: boolean = false): Evaluatable<string, string> {
    const parseRe = new RegExp([
        '(""|\'\')',
        '("(?:\\\\.|[^"\\\\])+")',
        "('(?:\\\\.|[^'\\\\])+')",
        '([=+\\-*\\/%<>&\\|\\^~!?:,;\\(\\)\\[\\]{}]+)',
        '([^"\'=+\\-*\\/%<>&\\|\\^~!?:,;\\(\\)\\[\\]{}\\s]+)'
    ].join('|'), 'g');

    let match;

    while ((match = parseRe.exec(code)) !== null) {
        if (match[1] === code) {
            return {
                original: code,
                isEvaluated: true,
                value: "",
            };
        } else if (match[2] === code || match[3] === code) {
            return {
                original: code,
                isEvaluated: true,
                value: code.slice(1, -1),
            }
        } else if (allowBasicBareword && match[5] === code) {
            if (match[5] === '$' || match[5] === '_' || match[5] === '@') {
                break;
            } else if (varTestRegexp.test(match[5])) {
                break;
            }

            return {
                original: code,
                isEvaluated: true,
                value: code,
            };
        }
    }

    return {
        original: code,
        isEvaluated: false,
    }
}
