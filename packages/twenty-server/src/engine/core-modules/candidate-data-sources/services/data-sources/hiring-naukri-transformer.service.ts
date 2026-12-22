import { Injectable } from '@nestjs/common';
import { PersonCandidateDraft } from 'twenty-shared';
import { DataProcessingUtils } from '../../utils/data-processing.utils';
import {
  BaseDataSourceTransformerService,
  TransformationContext,
} from './base-data-source-transformer.service';

// Exports write "NA" for an empty cell
const isBlank = (value: unknown): boolean =>
  value === null ||
  value === undefined ||
  (typeof value === 'string' && /^(|na|n\/a|-)$/i.test(value.trim())) ||
  (Array.isArray(value) && value.length === 0);

const textOf = (value: unknown): string =>
  isBlank(value) ? '' : String(value).trim();

// Rupees from the inbox JSON's { lacs, thousands, absolute }
const rupeesOf = (ctc: unknown): number | undefined => {
  if (!ctc || typeof ctc !== 'object') {
    return undefined;
  }

  const { absolute, lacs, thousands } = ctc as Record<string, unknown>;
  const rupees =
    typeof absolute === 'number' && absolute > 0
      ? absolute
      : Number(lacs ?? 0) * 100000 + Number(thousands ?? 0) * 1000;

  return rupees > 0 ? rupees : undefined;
};

// "20 Year(s) 4 Month(s)", "13.5" or 13 as years
const yearsOf = (value: unknown): number | null => {
  const text = textOf(value);
  const years = /(\d+(?:\.\d+)?)/.exec(text);

  if (!years) {
    return null;
  }

  const months = /(\d+)\s*month/i.exec(text);

  return (
    Math.round(
      (parseFloat(years[1]) + (months ? parseInt(months[1], 10) / 12 : 0)) * 10,
    ) / 10
  );
};

const labelsOf = (values: unknown, key: string): string =>
  Array.isArray(values)
    ? values
        .map((value) =>
          value && typeof value === 'object'
            ? textOf((value as Record<string, unknown>)[key])
            : textOf(value),
        )
        .filter((label) => label !== '')
        .join(', ')
    : textOf(values);

@Injectable()
export class HiringNaukriTransformerService extends BaseDataSourceTransformerService {
  constructor(dataProcessingUtils: DataProcessingUtils) {
    super(dataProcessingUtils);
  }

  getDataSourceIdentifier(): string {
    return 'hiring_naukri';
  }

  transformToUserProfile(
    candidateData: any,
    context: TransformationContext,
  ): PersonCandidateDraft {
    // When data comes from Excel-only (no JSON), map Excel column headers to expected keys
    candidateData = this.normalizeExcelRow(candidateData);
    console.log(
      'Transforming hiring naukri profile for candidate data:',
      candidateData,
    );
    const userProfile = this.createBaseUserProfile(candidateData, context);

    // Use simplified base methods
    this.processNameData(candidateData, userProfile);
    this.processContactData(candidateData, userProfile);
    this.processSkillsData(candidateData, userProfile);
    this.processIndustryData(candidateData, userProfile);
    this.setJobInfo(candidateData, userProfile);
    this.processSalaryData(candidateData, userProfile);

    // Process hiring-specific data
    this.processHiringProfileData(candidateData, userProfile);
    this.processHiringLocationData(candidateData, userProfile);
    this.processHiringExperienceData(candidateData, userProfile);
    this.processHiringEducationData(candidateData, userProfile);
    this.processHiringSpecificData(candidateData, userProfile);

    return userProfile;
  }

  /**
   * Maps Naukri Hiring Excel export column headers to the keys expected by the transformer.
   * Used when profiles are uploaded from Excel-only (no JSON); ensures all Excel columns
   * (email, phone, salary, experience, education, etc.) are normalized and stored correctly.
   */
  private normalizeExcelRow(candidateData: any): any {
    if (!candidateData || typeof candidateData !== 'object') {
      return candidateData;
    }
    const row = { ...candidateData };

    const setIf = (excelKey: string, targetKey: string): void => {
      const v = row[excelKey];
      if (v != null && v !== '' && row[targetKey] == null) {
        row[targetKey] = v;
      }
    };
    const setFirst = (excelKeys: string[], targetKey: string): void => {
      if (row[targetKey] != null && row[targetKey] !== '') return;
      for (const k of excelKeys) {
        if (row[k] != null && row[k] !== '') {
          row[targetKey] = row[k];
          return;
        }
      }
    };

    // Name
    setIf('Name', 'name');

    // Current location
    setFirst(['Current Location', 'Current location'], 'currentCity');
    if (row.currentCity) row.current_city = row.currentCity;

    // Company
    setIf('Curr. Company name', 'companyName');

    // Email – ensure base processContactData and processHiringSpecificData get it
    setFirst(['Email ID', 'Email', 'Email Id', 'E-mail'], 'email');
    if (row.email) row.email_address = row.email;

    // Phone – base processContactData reads 'Phone Number', phone, phoneNumber, phone_number
    setFirst(
      [
        'Phone Number',
        'Phone',
        'Mobile',
        'Mobile Number',
        'Contact Number',
        'Contact No',
        'Phone No',
      ],
      'phoneNumber',
    );
    if (row.phoneNumber) {
      row.phone_number = row.phoneNumber;
      row['Phone Number'] = row.phoneNumber;
    }

    // Salary
    setFirst(
      [
        'Annual Salary',
        'Salary',
        'CTC',
        'Current CTC',
        'Current Salary',
        'Expected CTC',
      ],
      'annual_salary',
    );
    if (row.annual_salary) {
      row.currentSalary = row.annual_salary;
      row.salary = row.annual_salary;
    }

    // Total experience (years) – for inferredYearsExperience and experience logic
    setFirst(
      [
        'Total Experience',
        'Experience',
        'Experience (Yrs)',
        'Years of Experience',
        'Work Experience',
      ],
      'total_experience',
    );
    if (
      row.total_experience != null &&
      row.total_experience !== '' &&
      !Array.isArray(row.workExp)
    ) {
      row.workExp = row.total_experience;
    }

    // Notice period
    setFirst(
      [
        'Notice period/ Availability to join',
        'Notice Period',
        'Notice period',
        'Availability',
      ],
      'noticePeriod',
    );
    if (row.noticePeriod) row.notice_period = row.noticePeriod;

    // Key skills
    setFirst(['Key Skills', 'Skills', 'Key skills'], 'keySkills');
    if (row.keySkills) row.skills = row.keySkills;

    // Industry
    setIf('Industry', 'industry');

    // Preferred locations
    setFirst(
      ['Preferred Locations', 'Preferred Location', 'Preferred locations'],
      'preferredLocations',
    );
    if (row.preferredLocations)
      row.preferred_locations = row.preferredLocations;

    // Education – build education array from UG/PG columns for Excel-only (used by processHiringEducationData)
    const ugInstitute =
      row['UG University/institute Name'] ??
      row['UG University/Institute Name'] ??
      row.ug_institute_name;
    const ugDegree =
      row['Under Graduation degree'] ??
      row['UG Degree'] ??
      row.ug_graduation_degree;
    const ugYear = row['UG Graduation year'] ?? row.ug_graduation_year;
    const pgInstitute =
      row['PG university/institute name'] ??
      row['PG University/Institute name'] ??
      row.pg_institute_name;
    const pgDegree =
      row['Post graduation degree'] ??
      row['PG Degree'] ??
      row.pg_graduation_degree;
    const pgYear = row['PG Graduation year'] ?? row.pg_graduation_year;
    if (!row.education || !Array.isArray(row.education)) {
      // One entry per level the export fills: degree, specialization, institute
      const levels = [
        {
          degreeType: 'Under Graduate',
          institute: ugInstitute,
          degree: ugDegree,
          specialization: row['UG specialization'] ?? row['UG Specialization'],
          year: ugYear,
        },
        {
          degreeType: 'Post Graduate',
          institute: pgInstitute,
          degree: pgDegree,
          specialization: row['PG specialization'] ?? row['PG Specialization'],
          year: pgYear,
        },
        {
          degreeType: 'Doctorate',
          institute:
            row['Doctorate university/institute name'] ??
            row['Doctorate University/Institute name'],
          degree: row['Doctorate degree'] ?? row['Doctorate Degree'],
          specialization:
            row['Doctorate specialization'] ?? row['Doctorate Specialization'],
          year: row['Doctorate Graduation year'],
        },
      ].filter(
        (level) =>
          !isBlank(level.institute) ||
          !isBlank(level.degree) ||
          !isBlank(level.specialization),
      );

      if (levels.length > 0) {
        row.education = levels.map((level) => ({
          institute: textOf(level.institute) || null,
          degree: textOf(level.degree) || null,
          specialization: textOf(level.specialization) || null,
          degreeType: level.degreeType,
          year: textOf(level.year) || null,
        }));
        row.educationDetails = row.education;
      }
    }

    // Resume headline (common typo in exports)
    setFirst(
      ['Resume Headline', 'Resumen Headline', 'Headline'],
      'resumeHeadline',
    );
    if (row.resumeHeadline) row.resume_headline = row.resumeHeadline;

    // Marital status, gender, birth date
    setIf('Marital Status', 'maritalStatus');
    setIf('Gender', 'gender');
    setFirst(['Date of Birth', 'DOB', 'Birth Date'], 'birth_date');

    // Home town
    setFirst(['Home Town/City', 'Home Town', 'Hometown', 'City'], 'homeTown');

    return row;
  }

  private processHiringProfileData(
    candidateData: any,
    userProfile: PersonCandidateDraft,
  ): void {
    const profileUrl = candidateData.profile_url || candidateData.profileUrl;

    if (profileUrl) {
      userProfile.profileUrl = profileUrl;
    }

    // Set job name (the position they're applying for) from 'Job Title' field
    userProfile.jobName =
      candidateData['Job Title'] || candidateData.jobTitle || '';
    userProfile.jobCompanyName =
      candidateData['Curr. Company name'] || candidateData.currentCompany || '';

    // Set job title (their current designation) from 'Curr. Company Designation' field
    userProfile.jobTitle =
      candidateData['Curr. Company Designation'] ||
      candidateData.designation ||
      candidateData.currentDesignation ||
      '';
    userProfile.profileTitle = userProfile.jobTitle;

    // Set profile summary
    if (candidateData.profileSummary || candidateData.summary) {
      userProfile.profileTitle =
        candidateData.profileSummary || candidateData.summary;
    }
  }

  private processHiringLocationData(
    candidateData: any,
    userProfile: PersonCandidateDraft,
  ): void {
    const currentCity =
      candidateData.currentCity ||
      candidateData.current_city ||
      candidateData['Current Location'];
    const preferredLocations =
      candidateData.preferredLocations || candidateData.preferred_locations;
    const homeTown = candidateData['Home Town/City'] || candidateData.homeTown;

    if (currentCity) {
      userProfile.locationName = currentCity;
      userProfile.locations = [
        {
          name: currentCity,
          locality: null,
          region: null,
          subregion: null,
          country: null,
          continent: null,
          type: 'current',
          geo: null,
          postal_code: null,
          zip_plus_4: null,
          street_address: null,
          address_line_2: null,
          most_recent: true,
          is_primary: true,
          last_updated: new Date().toISOString(),
        },
      ];

      // Add home town if different from current city
      if (homeTown && homeTown !== currentCity) {
        userProfile.locations.push({
          name: homeTown,
          locality: null,
          region: null,
          subregion: null,
          country: null,
          continent: null,
          type: 'hometown',
          geo: null,
          postal_code: null,
          zip_plus_4: null,
          street_address: null,
          address_line_2: null,
          most_recent: false,
          is_primary: false,
          last_updated: new Date().toISOString(),
        });
      }

      // Add preferred locations
      if (preferredLocations) {
        const preferredLocationsList = Array.isArray(preferredLocations)
          ? preferredLocations
          : preferredLocations.split(',').map((loc: string) => loc.trim());

        preferredLocationsList.forEach((loc: string) => {
          if (loc && loc !== currentCity && loc !== homeTown) {
            userProfile.locations.push({
              name: loc,
              locality: null,
              region: null,
              subregion: null,
              country: null,
              continent: null,
              type: 'preferred',
              geo: null,
              postal_code: null,
              zip_plus_4: null,
              street_address: null,
              address_line_2: null,
              most_recent: false,
              is_primary: false,
              last_updated: new Date().toISOString(),
            });
          }
        });
      }
    }
  }

  private processHiringExperienceData(
    candidateData: any,
    userProfile: PersonCandidateDraft,
  ): void {
    // Hiring Naukri provides work experience as structured data (JSON) or scalar fields (Excel)
    const workExp =
      candidateData.workExp ||
      candidateData.work_experience ||
      candidateData.experience;

    if (workExp && Array.isArray(workExp)) {
      userProfile.experience = workExp.map((exp, index) => {
        const startDate = this.dataProcessingUtils.formatDate(
          exp.workingFrom || exp.start_date,
        );
        const endDate = this.dataProcessingUtils.formatDate(
          exp.workingTo || exp.end_date,
        );

        return {
          company: {
            name: exp.company || exp.companyName || '',
          },
          title: {
            name:
              (exp.designation || exp.title || exp.role || '') +
              (exp.isInternshipExp === true ? ' (internship)' : ''),
          },
          startDate: startDate,
          endDate: endDate,
          isCurrent: exp.current === '1' || exp.current === true,
          description:
            [
              textOf(exp.deptName) ? `department ${textOf(exp.deptName)}` : '',
              textOf(exp.jobProfile || exp.description),
            ]
              .filter((part) => part !== '')
              .join(': ') || null,
        };
      });

      this.calculateExperienceStats(userProfile);
    } else {
      // Excel-only or no array: set years from Total Experience and optionally one experience entry from current company/designation
      const totalExpRaw =
        candidateData['Total Experience'] ??
        candidateData.total_experience ??
        candidateData.workExp ??
        candidateData.experience;
      if (totalExpRaw != null && totalExpRaw !== '') {
        const str = totalExpRaw.toString();
        const match = str.match(/(\d+(?:\.\d+)?)/);
        if (match) {
          userProfile.inferredYearsExperience = parseFloat(match[1]);
        } else {
          userProfile.inferredYearsExperience = parseFloat(str);
        }
      }
      // Build a single experience entry from current company/designation (Excel columns) so experience is not empty
      const company =
        candidateData['Curr. Company name'] ??
        candidateData.companyName ??
        candidateData.currentCompany;
      const designation =
        candidateData['Curr. Company Designation'] ??
        candidateData.designation ??
        candidateData.currentDesignation;
      if (company || designation) {
        userProfile.experience = [
          {
            company: { name: company ?? '' },
            title: { name: designation ?? '' },
            startDate: null,
            endDate: null,
          },
        ];
      }
    }
  }

  private processHiringEducationData(
    candidateData: any,
    userProfile: PersonCandidateDraft,
  ): void {
    let education = candidateData.education || candidateData.educationDetails;

    // Excel-only: build education array from UG/PG columns if not already an array
    if (!education || !Array.isArray(education)) {
      const ugInstitute =
        candidateData['UG University/institute Name'] ??
        candidateData['UG University/Institute Name'] ??
        candidateData.ug_institute_name;
      const ugDegree =
        candidateData['Under Graduation degree'] ??
        candidateData['UG Degree'] ??
        candidateData.ug_graduation_degree;
      const ugYear =
        candidateData['UG Graduation year'] ?? candidateData.ug_graduation_year;
      const pgInstitute =
        candidateData['PG university/institute name'] ??
        candidateData['PG University/Institute name'] ??
        candidateData.pg_institute_name;
      const pgDegree =
        candidateData['Post graduation degree'] ??
        candidateData['PG Degree'] ??
        candidateData.pg_graduation_degree;
      const pgYear =
        candidateData['PG Graduation year'] ?? candidateData.pg_graduation_year;
      education = [];
      if (ugInstitute || ugDegree || ugYear) {
        education.push({
          institute: ugInstitute ?? null,
          degree: ugDegree ?? null,
          course: ugDegree ?? null,
          passingYear: ugYear ?? null,
          startYear: ugYear,
          endYear: ugYear,
        });
      }
      if (pgInstitute || pgDegree || pgYear) {
        education.push({
          institute: pgInstitute ?? null,
          degree: pgDegree ?? null,
          course: pgDegree ?? null,
          passingYear: pgYear ?? null,
          startYear: pgYear,
          endYear: pgYear,
        });
      }
    }

    if (education && education.length > 0) {
      userProfile.education = education.map((edu: any) => ({
        institute: {
          name:
            edu.institute ||
            edu.school ||
            edu.university ||
            edu.college ||
            null,
          type: edu.type || null,
          location: null,
          profiles: [],
          website: null,
        },
        degrees:
          [
            [
              textOf(edu.degreeType),
              textOf(edu.degree || edu.course || edu.qualification),
            ]
              .filter((part) => part !== '')
              .join(': '),
            // Full time or part time / distance
            textOf(edu.courseType) ? `(${textOf(edu.courseType)})` : '',
          ]
            .filter((part) => part !== '')
            .join(' ') || null,
        start_date: this.dataProcessingUtils.formatDate(
          edu.passingYear ?? edu.startYear,
        ),
        // The inbox JSON gives the passing year only
        end_date: this.dataProcessingUtils.formatDate(
          edu.passingYear ?? edu.endYear ?? (edu.year ? `${edu.year}` : null),
        ),
        gpa: edu.percentage || edu.gpa || edu.marks || null,
        majors: textOf(edu.specialization) ? [textOf(edu.specialization)] : [],
        minors: [],
        locations: null,
      }));
    }
  }

  private processHiringSpecificData(
    candidateData: any,
    userProfile: PersonCandidateDraft,
  ): void {
    // Process phone numbers from hiring naukri specific structure
    // Only override if we have valid phone numbers from the array structure
    if (candidateData.phoneNumber && Array.isArray(candidateData.phoneNumber)) {
      const phoneNumbers = candidateData.phoneNumber
        .map((phone: any) => phone.value || phone.formattedNumber)
        .filter((phone: any) => phone && phone !== null);

      if (phoneNumbers.length > 0) {
        const cleanedPhones =
          this.dataProcessingUtils.cleanPhoneNumbers(phoneNumbers);
        if (cleanedPhones.length > 0) {
          userProfile.phoneNumbers = cleanedPhones;
          userProfile.phoneNumber = cleanedPhones[0] || '';
        }
      }
    }
    // Note: We don't need to process the string field here as it's already handled by processContactData

    // Process email from hiring naukri specific structure
    // Only override if we have valid emails from the specific field
    if (candidateData.email && candidateData.email !== null) {
      const cleanedEmails = this.dataProcessingUtils.cleanEmailAddresses(
        candidateData.email,
      );
      if (cleanedEmails.length > 0) {
        userProfile.emailAddresses = cleanedEmails;
        userProfile.emailAddress = cleanedEmails[0] || '';
      }
    }
    // Note: We don't need to process the 'Email ID' field here as it's already handled by processContactData

    // Process salary information
    const annualSalary =
      candidateData['Annual Salary'] ||
      candidateData.annual_salary ||
      candidateData.currentSalary ||
      candidateData.salary ||
      rupeesOf(candidateData.ctc);

    if (annualSalary) {
      const salaryNumber =
        this.dataProcessingUtils.extractSalaryNumber(annualSalary);
      userProfile.inferredSalary = salaryNumber;
    }

    // Process experience from multiple fields
    const totalExperience =
      candidateData['Total Experience'] ||
      candidateData.experience?.years ||
      candidateData.total_experience;

    if (totalExperience) {
      userProfile.inferredYearsExperience = yearsOf(totalExperience);
    }

    const months = Number(candidateData.experience?.months ?? 0);
    if (
      typeof candidateData.experience?.years === 'number' &&
      months > 0 &&
      isBlank(candidateData['Total Experience'])
    ) {
      userProfile.inferredYearsExperience =
        Math.round((candidateData.experience.years + months / 12) * 10) / 10;
    }

    // Process notice period
    const noticePeriod =
      candidateData.noticePeriod ||
      candidateData['Notice period/ Availability to join'] ||
      candidateData.notice_period;

    if (noticePeriod) {
      userProfile.noticePeriod = noticePeriod;
    }

    // Process marital status
    const maritalStatus =
      candidateData['Marital Status'] || candidateData.maritalStatus;
    if (maritalStatus) {
      userProfile.maritalStatus = maritalStatus;
    }

    // Process birth date and age
    const birthDate =
      candidateData['Date of Birth'] || candidateData.birth_date;
    if (birthDate) {
      userProfile.birthDate = this.dataProcessingUtils.formatDate(birthDate);
    }

    // Process gender
    const gender = candidateData['Gender'] || candidateData.gender;
    if (gender) {
      userProfile.gender = gender;
    }

    // Process home town
    const homeTown = candidateData['Home Town/City'] || candidateData.homeTown;
    if (homeTown) {
      userProfile.homeTown = homeTown;
    }

    // Process education details
    const ugUniversity =
      candidateData['UG University/institute Name'] ||
      candidateData.ug_institute_name;
    const ugGraduationYear =
      candidateData['UG Graduation year'] || candidateData.ug_graduation_year;
    const ugDegree =
      candidateData['Under Graduation degree'] ||
      candidateData.ug_graduation_degree;
    const pgUniversity =
      candidateData['PG university/institute name'] ||
      candidateData.pg_institute_name;
    const pgGraduationYear =
      candidateData['PG Graduation year'] || candidateData.pg_graduation_year;
    const pgDegree =
      candidateData['Post graduation degree'] ||
      candidateData.pg_graduation_degree;

    if (ugUniversity) {
      userProfile.educationInstituteUg = ugUniversity;
    }

    if (ugDegree) {
      userProfile.educationCourseUg = ugDegree;
    }

    // Process resume headline
    const resumeHeadline =
      candidateData['Resume Headline'] ||
      candidateData['Resumen Headline'] ||
      candidateData.resumeHeadline ||
      candidateData.resume_headline;

    if (resumeHeadline) {
      userProfile.resumeHeadline = resumeHeadline;
    }

    // Process key skills
    const keySkills =
      candidateData['Key Skills'] ||
      candidateData.keySkills ||
      candidateData.key_skills;
    if (keySkills) {
      userProfile.keySkills = keySkills;
    }

    // Process industry
    const industry = candidateData['Industry'] || candidateData.industry;
    if (industry) {
      userProfile.industry = industry;
      userProfile.industries = [
        {
          name: industry,
          is_primary: true,
        },
      ];
    }

    // Process preferred locations
    const preferredLocations =
      candidateData.preferredLocations || candidateData.preferred_locations;
    if (preferredLocations) {
      userProfile.preferredLocations = preferredLocations;
    }

    // Process profile image
    const profileImage =
      candidateData.profileImageUrl ||
      candidateData.photo ||
      candidateData.display_picture;
    if (profileImage) {
      userProfile.displayPicture = profileImage;
    }

    // Set application ID if available
    if (candidateData.applicationId || candidateData.application_id) {
      userProfile.id =
        candidateData.applicationId || candidateData.application_id;
    }

    // Process call tracking params for URL generation (JSON flows)
    if (
      candidateData.callTrackingParams?.projectId &&
      candidateData.applicationId
    ) {
      const hiringUrl = `https://hiring.naukri.com/hiring/${candidateData.callTrackingParams.projectId}/apply/${candidateData.applicationId}`;
      const resumeDownloadUrl = `https://hiring.naukri.com/cloudgateway-rm/rm-document-services/v0/download/applications/${candidateData.applicationId}?projectId=${candidateData.callTrackingParams.projectId}`;

      userProfile.hiringNaukriUrl = {
        primaryLinkLabel: 'Hiring Naukri',
        primaryLinkUrl: hiringUrl,
      };
      userProfile.resumeDownloadUrl = resumeDownloadUrl;
    }

    // Excel-only flows: hiringNaukriUrl comes directly from the Excel hyperlink (last column)
    if (!userProfile.hiringNaukriUrl) {
      const excelHiringUrl =
        candidateData.hiringNaukriUrl || candidateData.hiring_naukri_url;
      if (
        typeof excelHiringUrl === 'string' &&
        excelHiringUrl.includes('hiring.naukri.com')
      ) {
        userProfile.hiringNaukriUrl = {
          primaryLinkLabel: 'Hiring Naukri',
          primaryLinkUrl: excelHiringUrl,
        };
        // If profileUrl is still empty, also set it from this link for convenience
        if (!userProfile.profileUrl) {
          userProfile.profileUrl = excelHiringUrl;
        }
      } else if (
        excelHiringUrl &&
        typeof excelHiringUrl === 'object' &&
        (excelHiringUrl as any).primaryLinkUrl
      ) {
        userProfile.hiringNaukriUrl = excelHiringUrl as {
          primaryLinkLabel: string;
          primaryLinkUrl: string;
        };
      }
    }

    // Process Q&A fields (Ans(...))
    const qaFields: Record<string, any> = {};
    Object.keys(candidateData).forEach((key) => {
      if (key.startsWith('Ans(')) {
        qaFields[key] = candidateData[key];
      }
    });
    if (Object.keys(qaFields).length > 0) {
      userProfile.qaFields = qaFields;
    }

    // Add other specific fields
    const additionalFields = [
      'candidateType',
      'sourceDetails',
      'appliedDate',
      'lastActive',
      'addedOn',
      'companyName',
      'Curr. Company name',
      'Current Location',
    ];

    const additionalData: Record<string, any> = {};
    additionalFields.forEach((field) => {
      if (candidateData[field]) {
        additionalData[field] = candidateData[field];
      }
    });
    if (Object.keys(additionalData).length > 0) {
      userProfile.additionalData = additionalData;
    }

    Object.assign(userProfile, this.readHiringExtras(candidateData));

    const lastActive = textOf(candidateData.lastActiveOnResdex).slice(0, 10);
    if (lastActive !== '') {
      userProfile.lastActivity = lastActive;
    }
  }

  // Excel columns and inbox JSON fields the draft type has no slot for;
  // compactNaukriOtherFields keeps them on the row so the judge reads them.
  // Date of birth, gender and marital status stay off: never ranked on.
  private readHiringExtras(candidateData: any): Record<string, unknown> {
    const comments = [1, 2, 3, 4, 5]
      .map((index) => textOf(candidateData[`Comment ${index}`]))
      .filter((comment) => comment !== '');
    const extras: Record<string, unknown> = {
      // The candidate's own write-up, and Naukri's generated one
      about: textOf(candidateData.summary),
      profileSummary: textOf(candidateData.profileSummary),
      insightTags: labelsOf(candidateData.insightTags?.positive, 'label'),
      functionalArea: textOf(candidateData.functionalArea),
      role: textOf(candidateData.role),
      highestDegree: textOf(candidateData.highestDegree),
      otherSkills: textOf(candidateData.mayAlsoKnowSkills),
      certificationsText: labelsOf(candidateData.certifications, 'name'),
      verifiedSkills: labelsOf(candidateData.assessedSkills, 'assessedSkill'),
      profileTags: labelsOf(candidateData.airexProfileTags, 'label'),
      activeStatus: textOf(candidateData.activeDateLabel),
      appliedDate: textOf(
        candidateData['Date of application'] ||
          candidateData.addedOn ||
          candidateData.appliedDate,
      ),
      candidateType: textOf(candidateData.candidateType),
      subIndustry: textOf(candidateData.subIndustry),
      pipelineStage: textOf(candidateData['Latest Pipeline Stage']),
      recruiterComments: comments.join(' | '),
      appliesFolder: textOf(candidateData['Applies folder']),
      expectedSalary: rupeesOf(candidateData.expectedCtc),
      ...(candidateData.isCurrentlyUnemployed === true && {
        currentlyUnemployed: true,
      }),
      // Naukri's own read of the fit against the job, labelled as such
      naukriMatch:
        candidateData.matchTags && typeof candidateData.matchTags === 'object'
          ? Object.entries(candidateData.matchTags as Record<string, unknown>)
              .map(
                ([key, value]) => `${key.replace(/Tag$/, '')} ${textOf(value)}`,
              )
              .join(', ')
          : '',
    };

    return Object.fromEntries(
      Object.entries(extras).filter(
        ([, value]) => value !== '' && value !== undefined,
      ),
    );
  }
}
