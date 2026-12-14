import Finder from "./finder";
import fs from "fs";
import {parseArgs} from "util";
import FileLogger from "fast-file-logger";
import {version} from "../package.json";

const toGeofeed = (geofeedsObjects) => geofeedsObjects.join("\n");

const logger = new FileLogger({
    logRotatePattern: "YYYY-MM-DD",
    filename: "error-%DATE%.log",
    symLink: false,
    directory: "./logs",
    maxRetainedFiles: 100,
    maxFileSizeMB: 100,
    compressOnRotation: false,
    label: "geofeed-finder",
    useUTC: true,
    format: ({data, timestamp}) => `${timestamp} ${data}`
});

const epilog = `Copyright (c) 2020-${new Date().getFullYear()}, Massimo Candela (https://massimocandela.com)`;

const optionsSpec = [
    {short: "v", long: "version", type: "boolean", description: "Show version number"},
    {short: "a", long: "af", type: "string", default: "4,6", description: "Address family"},
    {short: "o", long: "output", type: "string", default: "result.csv", description: "Output file"},
    {short: "t", long: "test", type: "string", description: "Test specific inetnum using RDAP"},
    {short: "c", long: "cache-whois", type: "string", default: "3", description: "Number of days whois cache validity"},
    {short: "g", long: "cache-geofeed", type: "string", default: "3", description: "Number of days geofeed file cache validity"},
    {short: "l", long: "cache-location", type: "string", default: ".cache/", description: "Cache directory location"},
    {short: "s", long: "silent", type: "boolean", description: "Silent mode, don't print errors"},
    {short: "u", long: "keep-invalid-subdivisions", type: "boolean", description: "Keep invalid subdivisions (accept invalid ISO regions/subdivisions)"},
    {short: "r", long: "remove-invalid-subdivisions", type: "boolean", description: "Remove invalid subdivisions but keep the rest of the geofeed if valid"},
    {short: "b", long: "arin-bulk", type: "boolean", description: "Use bulk whois data for ARIN: https://www.arin.net/reference/research/bulkwhois/"},
    {short: "p", long: "arin-skip-suballocations", type: "boolean", description: "Do not fetch ARIN's sub allocations. You will save considerable time but have a potentially partial output."},
    {short: "q", long: "detect-suballocations-locally", type: "boolean", description: "Detect ARIN's sub allocations locally instead of downloading a dump file."},
    {short: "z", long: "include-zip", type: "boolean", description: "Zip codes are deprecated in geofeed and by default are excluded from the output."},
    {short: "k", long: "keep-non-iso", type: "boolean", description: "Keep entries with invalid ISO codes"},
    {short: "d", long: "download-timeout", type: "string", description: "Interrupt downloading a geofeed file after seconds"},
    {short: "x", long: "non-strict", type: "boolean", description: "Accept malformed remarks"},
    {short: "i", long: "include", type: "string", default: "ripe,apnic,lacnic,afrinic,arin", description: "Include RIRs (comma-separated list)"},
    {short: "h", long: "help", type: "boolean", description: "Show help"}
];

const getHelp = () => {
    const flags = optionsSpec.map(i => `-${i.short}, --${i.long}`);
    const width = Math.max(...flags.map(i => i.length)) + 2;

    return [
        "Usage: geofeed-finder [options]",
        "",
        "Run Geofeed finder (default)",
        "",
        "Options:",
        ...optionsSpec.map((option, n) => `  ${flags[n].padEnd(width)}${option.description}${option.default !== undefined ? ` [default: ${option.default}]` : ""}`),
        "",
        epilog
    ].join("\n");
};

const parseCli = (argv) => {
    const spec = {};
    for (const {short, long, type} of optionsSpec) {
        spec[long] = {type, short};
    }

    const {values} = parseArgs({args: argv, options: spec, strict: false, allowPositionals: true});

    const result = {};
    for (const {short, long, type, default: defaultValue} of optionsSpec) {
        const value = values[long];

        if (type === "string" && value === true) {
            console.error(`${getHelp()}\n\nNot enough arguments following: ${short}`);
            process.exit(1);
        }
        result[short] = value ?? defaultValue;
    }

    if (result.h) {
        console.log(getHelp());
        process.exit(0);
    }

    if (result.v) {
        console.log(version);
        process.exit(0);
    }

    return result;
};

const params = parseCli(process.argv.slice(2));

const options = {
    logger,
    cacheDir: params.l || ".cache/",
    whoisCacheDays: parseInt(params.c),
    daysWhoisSuballocationsCache: 30, // Cannot be less than 7
    compileSuballocationLocally: !!params.q,
    skipSuballocations: !!params.p,
    geofeedCacheDays: parseInt(params.g),
    arinBulk: params.b,
    af: params.a.toString().split(",").map(i => parseInt(i)),
    includeZip: !!params.z,
    silent: !!params.s,
    keepNonIso: !!params.k,
    keepInvalidSubdivisions: !!params.u,
    removeInvalidSubdivisions: !!params.r,
    include: (params.i ?? "ripe,apnic,lacnic,afrinic,arin").split(","),
    output: params.o || "result.csv",
    test: params.t || null,
    strictGeofeedRemarks: !params.x,
    exitOnError: true,
    downloadTimeout: params.d || 20 // 0 is not a valid value
};

console.log(`geofeed-finder - ${epilog}`);

new Finder(options)
    .getGeofeeds()
    .then(data => {

        return new Promise((resolve, reject) => {
            try {
                if (!!options.test) {
                    if (/<a|<div|<span|<style|<link/gi.test(data)) {
                        console.log(`Error: is not CSV but HTML, stop with this nonsense!`);
                    } else {
                        console.log(toGeofeed(data));
                    }
                    resolve();

                } else {

                    fs.writeFileSync(options.output, "");
                    const out = fs.createWriteStream(options.output, {
                        flags: "a"
                    });

                    for (let line of data ?? []) {
                        out.write(line + "\n", "UTF8");
                    }

                    out.end();

                    out.on("finish", () => {
                        console.log(`Done! See ${options.output}`);
                        resolve();
                    });

                    out.on("error", reject);
                }
            } catch (error) {
                reject(error);
            }
        });

    })
    .catch(error => {
        logger.log(error.message);
    });