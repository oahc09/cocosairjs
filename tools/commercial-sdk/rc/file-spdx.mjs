import { createHash, randomUUID } from 'node:crypto';
const sha = (kind, data) => createHash(kind).update(data).digest('hex');
const noop = 'NOASSERTION';
// The caller owns provenance validation; this routine only serializes supplied package bytes.
export function fileSpdx({ name, versionInfo, reviewedPin, bytes, claims }) {
    const ids = [...bytes.keys()].sort(),
        files = ids.map((p, i) => ({
            SPDXID: 'SPDXRef-File-' + i,
            fileName: './' + p,
            checksums: ['sha1', 'sha256'].map((k) => ({
                algorithm: k.toUpperCase(),
                checksumValue: sha(k, bytes.get(p)),
            })),
            licenseConcluded: noop,
            licenseInfoInFiles: [noop],
            copyrightText: noop,
            comment: claims.get(p),
        }));
    const payloadId = sha('sha256', JSON.stringify(files.map((f) => [f.fileName, f.checksums[1].checksumValue])));
    return {
        spdxVersion: 'SPDX-2.3',
        dataLicense: 'CC0-1.0',
        SPDXID: 'SPDXRef-DOCUMENT',
        name: name + ' offline installed candidate',
        documentNamespace:
            'https://github.com/oahc09/cocosairjs/spdx/' +
            encodeURIComponent(name) +
            '/' +
            reviewedPin +
            '/' +
            payloadId +
            '/' +
            randomUUID(),
        creationInfo: {
            created: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
            creators: ['Tool: cocosair-commercial-rc-game-sbom-1'],
        },
        documentDescribes: ['SPDXRef-Package'],
        comment:
            'Actual package-file inventory only. No license or publishing approval. Other deliverables require separate inventories.',
        packages: [
            {
                name,
                SPDXID: 'SPDXRef-Package',
                downloadLocation: noop,
                filesAnalyzed: true,
                versionInfo,
                licenseConcluded: noop,
                licenseDeclared: noop,
                copyrightText: noop,
                packageVerificationCode: {
                    packageVerificationCodeValue: sha(
                        'sha1',
                        files
                            .map((f) => f.checksums[0].checksumValue)
                            .sort()
                            .join(''),
                    ),
                },
            },
        ],
        files,
        relationships: files.map((f) => ({
            spdxElementId: 'SPDXRef-Package',
            relationshipType: 'CONTAINS',
            relatedSpdxElement: f.SPDXID,
        })),
    };
}
