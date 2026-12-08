import json
import os
import sqlite3
import sys
from tempfile import TemporaryDirectory


def serialize_result(result, version):
    from openleads.models import evidence_of

    return {
        "email": result.email,
        "tier": result.tier,
        "confidence": result.confidence,
        "score": result.score,
        "confidencePct": result.confidence_pct,
        "evidence": evidence_of(result.email, result.signals),
        "reasons": result.reasons,
        "signals": result.signals,
        "version": version,
    }


def main():
    request = json.loads(sys.argv[1])
    name = request.get("name")
    domain = request.get("domain")
    if not isinstance(name, str) or not isinstance(domain, str):
        raise ValueError("A person's name and company domain are required.")

    import openleads

    try:
        result = openleads.find_email(name, domain, deep=False)
    except sqlite3.OperationalError as error:
        if "unable to open database file" not in str(error).lower():
            raise
        with TemporaryDirectory(prefix="gtm-openleads-") as lookup_dir:
            os.environ["OPENLEADS_HOME"] = lookup_dir
            result = openleads.find_email(name, domain, deep=False)
    print(json.dumps(serialize_result(result, openleads.__version__), ensure_ascii=True))


if __name__ == "__main__":
    main()
