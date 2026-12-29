import Link from "next/link";

export default function NotFound() {
  return (
    <div className="wrap">
      <div className="page-head">
        <h1>Page not found</h1>
        <p>
          There is no page at this address. If you were looking for a billing code, it may not be in this version of the dataset.
        </p>
        <div className="actions">
          <Link className="button primary" href="/browse">
            Browse all codes
          </Link>
          <Link className="button" href="/">
            Go to the overview
          </Link>
        </div>
      </div>
    </div>
  );
}
