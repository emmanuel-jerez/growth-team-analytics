export type CoverageAdSearchLoaderData =
  | {
      success: true;
      data: {
        adIds: string[];
        adIdSearch: string;
        isTruncated: boolean;
      };
    }
  | {
      success: false;
      error: string;
    };
