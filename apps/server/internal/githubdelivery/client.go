// Package githubdelivery owns the bounded GitHub publication protocol. Storage
// owns authorization and durable claims; tools never receive these credentials.
package githubdelivery

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/cofy-x/camp/apps/server/internal/configuration"
	"github.com/cofy-x/camp/apps/server/internal/githubhooks"
	"github.com/cofy-x/camp/apps/server/internal/orchestration"
	"github.com/cofy-x/camp/apps/server/internal/resources"
)

type Credentials interface {
	Read(string) (configuration.GitHubCredential, error)
}
type Files interface {
	Changes(context.Context, string, string, string, []string) ([]resources.Change, error)
	ReadFile(context.Context, string, string, string) ([]byte, error)
}
type Client struct {
	credentials Credentials
	files       Files
	http        *http.Client
	origin      string
}

func NewClient(credentials Credentials, files Files) *Client {
	transport := http.DefaultTransport.(*http.Transport).Clone()
	transport.ResponseHeaderTimeout = 15 * time.Second
	return &Client{credentials: credentials, files: files, http: &http.Client{Transport: transport, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}, origin: "https://api.github.com"}
}
func (c *Client) request(ctx context.Context, token, method, path string, body, out any) (int, http.Header, error) {
	var input io.Reader
	if body != nil {
		raw, e := json.Marshal(body)
		if e != nil {
			return 0, nil, e
		}
		input = bytes.NewReader(raw)
	}
	req, e := http.NewRequestWithContext(ctx, method, c.origin+path, input)
	if e != nil {
		return 0, nil, e
	}
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Accept", "application/vnd.github+json")
	req.Header.Set("X-GitHub-Api-Version", "2022-11-28")
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("User-Agent", "Camp")
	response, e := c.http.Do(req)
	if e != nil {
		return 0, nil, errors.New("GitHub did not confirm the response")
	}
	defer response.Body.Close()
	raw, e := io.ReadAll(io.LimitReader(response.Body, 8<<20+1))
	if e != nil && response.StatusCode >= 200 && response.StatusCode < 300 {
		return 0, response.Header, errors.New("GitHub did not confirm the response")
	}
	if len(raw) > 8<<20 {
		return response.StatusCode, response.Header, errors.New("The GitHub response could not be read within its limit")
	}
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		return response.StatusCode, response.Header, nil
	}
	if out != nil && json.Unmarshal(raw, out) != nil {
		return response.StatusCode, response.Header, errors.New("GitHub returned an invalid response")
	}
	return response.StatusCode, response.Header, nil
}

type repository struct {
	ID            int64  `json:"id"`
	FullName      string `json:"full_name"`
	DefaultBranch string `json:"default_branch"`
	Private       bool   `json:"private"`
	Permissions   struct {
		Push bool `json:"push"`
	} `json:"permissions"`
}

type githubActor struct {
	ID int64 `json:"id"`
}

type gitRef struct {
	Object struct {
		SHA  string `json:"sha"`
		Type string `json:"type"`
	} `json:"object"`
}

func (c *Client) Verify(ctx context.Context, token string, input orchestration.GitHubRepositoryInput) (out orchestration.GitHubRepository, err error) {
	if !githubhooks.RepositoryPattern.MatchString(input.Repository) {
		return out, errors.New("Use owner/repository for a GitHub repository")
	}
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	var actor githubActor
	status, _, e := c.request(ctx, token, "GET", "/user", nil, &actor)
	if e != nil || status != 200 || actor.ID < 1 {
		return out, errors.New("The GitHub credential could not be verified")
	}
	var repo repository
	status, _, e = c.request(ctx, token, "GET", "/repos/"+input.Repository, nil, &repo)
	if e != nil || status != 200 || repo.ID < 1 || !strings.EqualFold(repo.FullName, input.Repository) || !repo.Permissions.Push {
		return out, errors.New("The credential needs write access to this exact GitHub repository")
	}
	out = orchestration.GitHubRepository{Repository: repo.FullName, RepositoryID: repo.ID, DefaultBranch: repo.DefaultBranch, Private: repo.Private, ActorID: actor.ID, Enabled: input.Enabled}
	workflow := func(name string) (int64, error) {
		if name == "" {
			return 0, nil
		}
		if strings.ContainsAny(name, "/\\?#") || len(name) > 128 {
			return 0, errors.New("Use the workflow filename, such as ci.yml")
		}
		var w struct {
			ID    int64  `json:"id"`
			State string `json:"state"`
		}
		status, _, e := c.request(ctx, token, "GET", "/repos/"+out.Repository+"/actions/workflows/"+url.PathEscape(name), nil, &w)
		if e != nil || status != 200 || w.ID < 1 || w.State != "active" {
			return 0, errors.New("The selected GitHub workflow is unavailable or disabled")
		}
		return w.ID, nil
	}
	out.CIWorkflowID, err = workflow(input.CIWorkflow)
	if err != nil {
		return out, err
	}
	out.CIWorkflow = input.CIWorkflow
	out.DeploymentWorkflowID, err = workflow(input.DeploymentWorkflow)
	out.DeploymentWorkflow = input.DeploymentWorkflow
	return
}

type protocolError struct {
	status    int
	uncertain bool
	headers   http.Header
}

func (e protocolError) Error() string { return "The GitHub operation was not confirmed" }
func (c *Client) call(ctx context.Context, token, method, path string, body, out any) error {
	status, headers, e := c.request(ctx, token, method, path, body, out)
	if e != nil || status >= 500 || status == 0 {
		return protocolError{status: status, uncertain: method != "GET", headers: headers}
	}
	if status < 200 || status >= 300 {
		return protocolError{status: status, headers: headers}
	}
	return nil
}
func missing(err error) bool                           { var e protocolError; return errors.As(err, &e) && e.status == 404 }
func uncertain(err error) bool                         { var e protocolError; return errors.As(err, &e) && e.uncertain }
func marker(d orchestration.GitHubDelivery) string     { return "<!-- camp-delivery:" + d.ID + " -->" }
func sourceBody(d orchestration.GitHubDelivery) string { return d.PullRequestBody() }

// Step dispatches at most one visible effect. Lost responses are reconciled with
// reads in the same invocation; absence never authorizes a second write.
type deliveryStep struct {
	c         *Client
	ctx       context.Context
	token     string
	base      string
	d         orchestration.GitHubDelivery
	result    orchestration.GitHubDeliveryResult
	reconcile bool
}

func (s *deliveryStep) fail(reason string) orchestration.GitHubDeliveryResult {
	s.result.Delivery.Status = "blocked"
	if s.reconcile {
		s.result.Delivery.Status, s.result.Delivery.Reconcile = "unknown", true
	}
	s.result.Delivery.Reason = reason
	if s.result.Delivery.FailureCode == "" {
		s.result.Delivery.FailureCode = "action_failed"
	}
	return s.result
}

func (s *deliveryStep) failWith(code, reason string) orchestration.GitHubDeliveryResult {
	s.result.Delivery.FailureCode = code
	return s.fail(reason)
}

func (s *deliveryStep) scheduleCheck(at time.Time) {
	if deadline, err := time.Parse(time.RFC3339Nano, s.d.Deadline); err == nil && at.After(deadline) {
		at = deadline
	}
	s.result.Delivery.NextCheckAt = at.UTC().Format(time.RFC3339Nano)
}

func (s *deliveryStep) readFailure(err error, reason string) orchestration.GitHubDeliveryResult {
	if s.result.Delivery.Stage == "merge" && !s.reconcile {
		s.result.Delivery.Stage = "checks"
	}
	var scope evidenceError
	if errors.As(err, &scope) {
		return s.failWith("check_scope", scope.Error())
	}
	if retry, ok := githubReadRetry(err, time.Now()); ok && !s.d.Reconcile {
		if s.d.ReadFailures >= 3 {
			if s.result.Delivery.WorkflowObservationStage() {
				return s.failWith("read_unavailable", "GitHub is still unavailable. Check the recorded delivery again.")
			}
			return s.failWith("connection", reason)
		}
		s.result.Delivery.ReadFailures++
		s.result.Delivery.Status, s.result.Delivery.Reason = "waiting", "Waiting for GitHub to respond."
		s.scheduleCheck(retry)
		return s.result
	}
	return s.failWith("connection", reason)
}

func (s *deliveryStep) next(stage string) {
	s.result.Delivery.Stage = stage
	s.result.Delivery.Status = "queued"
	s.result.Delivery.NextCheckAt = time.Now().UTC().Format(time.RFC3339Nano)
	s.result.Delivery.Reason = ""
	s.result.Delivery.Reconcile = false
	s.result.Delivery.FailureCode, s.result.Delivery.ReadFailures = "", 0
	s.result.Delivery.CheckURL, s.result.Delivery.RepairCause, s.result.Delivery.Diagnostics = "", "", ""
}

func (s *deliveryStep) done() {
	s.result.Delivery.Status = "succeeded"
	s.result.Delivery.Reason = ""
	s.result.Delivery.Reconcile = false
	s.result.Delivery.CheckURL, s.result.Delivery.RepairCause, s.result.Delivery.Diagnostics = "", "", ""
}

func (s *deliveryStep) wait(reason string) orchestration.GitHubDeliveryResult {
	s.result.Delivery.Checks++
	if s.result.Delivery.Checks >= 120 {
		return s.failWith("check_ended", "The finite GitHub check allowance ended. Check again after reviewing the recorded delivery.")
	}
	s.result.Delivery.FailureCode, s.result.Delivery.ReadFailures = "", 0
	s.result.Delivery.Status = "waiting"
	s.result.Delivery.Reason = reason
	s.scheduleCheck(time.Now().Add(30 * time.Second))
	return s.result
}

func (s *deliveryStep) confirmRepairPR() error {
	var pr pullRequest
	path := s.base + "/pulls/" + strconv.FormatInt(s.d.PullRequest, 10)
	if err := s.c.call(s.ctx, s.token, "GET", path, nil, &pr); err != nil {
		return err
	}
	if !validPR(pr, s.d) || pr.State != "open" {
		return evidenceError{"The pull request changed while its repair evidence was read. Review its current source."}
	}
	return nil
}

func (s *deliveryStep) readPRChecks() (workflowCheck, error) {
	check, err := s.c.checks(s.ctx, s.token, s.base, s.d.HeadSHA, s.d.CIWorkflowID, "pull_request")
	if err != nil || check.state != workflowSourceFailure {
		return check, err
	}
	if err = s.confirmRepairPR(); err != nil {
		return workflowCheck{}, err
	}
	return check, nil
}

func (s *deliveryStep) applyPRCheck(check workflowCheck) orchestration.GitHubDeliveryResult {
	s.result.Delivery.Stage = "checks"
	s.result.Delivery.CheckURL = check.url(s.d.Repository)
	s.result.Delivery.Diagnostics = check.diagnostics
	switch check.state {
	case workflowSourceFailure:
		s.result.Delivery.RepairCause = orchestration.GitHubRepairSourceCI
		return s.failWith("ci_source_failed", "An authorized source check failed on this pull request.")
	case workflowNeedsInspection:
		return s.failWith("ci_inspection", check.reason)
	default:
		return s.wait("Waiting for CI.")
	}
}

func (s *deliveryStep) applyReviewFeedback(feedback string) orchestration.GitHubDeliveryResult {
	s.result.Delivery.Stage = "checks"
	if err := s.confirmRepairPR(); err != nil {
		return s.readFailure(err, "The current pull request could not be confirmed after reading its reviews.")
	}
	s.result.Delivery.Diagnostics = feedback
	s.result.Delivery.RepairCause = orchestration.GitHubRepairApprovedReview
	return s.failWith("review_changes", "An approved reviewer requested changes on this exact source version.")
}

func (s *deliveryStep) finishEffect(effectErr error) orchestration.GitHubDeliveryResult {
	if effectErr != nil {
		if s.reconcile {
			s.result.Delivery.Status = "unknown"
			s.result.Delivery.Reconcile = true
			s.result.Delivery.Reason = "GitHub has not confirmed the recorded action. Check its receipt; Camp will not resend it."
			return s.result
		}
		return s.fail("GitHub rejected the authorized " + strings.ReplaceAll(s.d.Stage, "_", " ") + " action. Repair its permission, source conflict, or repository rule.")
	}
	if s.result.Effect != "" && s.result.Outcome == "" {
		s.result.Outcome = "confirmed"
	}
	return s.result
}

func (s *deliveryStep) prepare() orchestration.GitHubDeliveryResult {
	if s.d.SourceSelection != "gitignore-v1" {
		return s.fail("Review and authorize the source selection before preparing this delivery.")
	}
	if s.d.Spec.VersionLine != "" {
		tag, err := s.c.sourceTag(s.ctx, s.d)
		if err != nil {
			return s.failWith("version", err.Error())
		}
		s.d.Spec.Tag, s.result.Delivery.Spec.Tag = tag, tag
	}
	if s.d.Spec.Mode == "release" {
		var tag any
		err := s.c.call(s.ctx, s.token, "GET", s.base+"/git/ref/tags/"+url.PathEscape(s.d.Spec.Tag), nil, &tag)
		if err == nil {
			return s.failWith("version", "The authorized release tag already exists. Review the accepted source version before delivering.")
		}
		if !missing(err) {
			return s.readFailure(err, "The release version could not be checked.")
		}
	}
	head, parent, e := s.c.prepare(s.ctx, s.token, s.base, s.d)
	if e != nil {
		return s.failWith("source_changed", "The accepted patch could not be prepared: "+e.Error())
	}
	s.result.Delivery.HeadSHA, s.result.Delivery.BaseSHA = head, parent
	if s.d.PreviousHeadSHA != "" {
		s.next("update_branch")
	} else {
		s.next("branch")
	}
	return s.finishEffect(nil)
}

func (s *deliveryStep) updateBranch() orchestration.GitHubDeliveryResult {
	path := s.base + "/git/refs/heads/" + url.PathEscape(s.d.Branch)
	var ref gitRef
	if e := s.c.call(s.ctx, s.token, "GET", s.base+"/git/ref/heads/"+url.PathEscape(s.d.Branch), nil, &ref); e != nil {
		return s.readFailure(e, "The delivery branch could not be checked.")
	}
	var effectErr error
	if !s.reconcile {
		if ref.Object.SHA != s.d.PreviousHeadSHA {
			return s.failWith("source_changed", "The pull request branch changed outside this repair. Review its source.")
		}
		s.result.Effect = "update_branch"
		effectErr = s.c.call(s.ctx, s.token, "PATCH", path, map[string]any{"sha": s.d.HeadSHA, "force": false}, &ref)
		if uncertain(effectErr) {
			s.result.Outcome, s.reconcile = "unknown", true
			effectErr = s.c.call(s.ctx, s.token, "GET", s.base+"/git/ref/heads/"+url.PathEscape(s.d.Branch), nil, &ref)
		}
	}
	if effectErr == nil && ref.Object.SHA == s.d.HeadSHA && ref.Object.Type == "commit" {
		s.next("checks")
	} else if effectErr == nil {
		effectErr = errors.New("The repaired branch head is not confirmed")
	}
	return s.finishEffect(effectErr)
}

func (s *deliveryStep) createBranch() orchestration.GitHubDeliveryResult {
	path := s.base + "/git/ref/heads/" + url.PathEscape(s.d.Branch)
	var ref gitRef
	var effectErr error
	if s.reconcile {
		effectErr = s.c.call(s.ctx, s.token, "GET", path, nil, &ref)
	} else {
		s.result.Effect = "branch"
		effectErr = s.c.call(s.ctx, s.token, "POST", s.base+"/git/refs", map[string]any{"ref": "refs/heads/" + s.d.Branch, "sha": s.d.HeadSHA}, &ref)
		if uncertain(effectErr) {
			s.result.Outcome = "unknown"
			s.reconcile = true
			effectErr = s.c.call(s.ctx, s.token, "GET", path, nil, &ref)
		}
	}
	if effectErr == nil && ref.Object.SHA == s.d.HeadSHA && ref.Object.Type == "commit" {
		s.next("pull_request")
	} else if effectErr == nil {
		effectErr = errors.New("The branch points to a different source version")
	}
	return s.finishEffect(effectErr)
}

func (s *deliveryStep) createPR() orchestration.GitHubDeliveryResult {
	var pr pullRequest
	var effectErr error
	if s.reconcile {
		effectErr = s.c.findPullRequest(s.ctx, s.token, s.base, s.d, &pr)
	} else {
		s.result.Effect = "pull_request"
		effectErr = s.c.call(s.ctx, s.token, "POST", s.base+"/pulls", map[string]any{"title": s.d.Title, "head": s.d.Branch, "base": s.d.Spec.BaseBranch, "body": sourceBody(s.d), "maintainer_can_modify": false}, &pr)
		if uncertain(effectErr) {
			s.result.Outcome = "unknown"
			s.reconcile = true
			effectErr = s.c.findPullRequest(s.ctx, s.token, s.base, s.d, &pr)
		}
	}
	if effectErr == nil && !validPR(pr, s.d) {
		effectErr = errors.New("The pull request does not match the authorized source and destination")
	}
	if effectErr == nil {
		s.result.Delivery.PullRequest, s.result.Delivery.PullRequestURL = pr.Number, pr.URL
		if s.d.Spec.Mode == "pr" {
			s.done()
		} else {
			s.next("checks")
		}
	}
	return s.finishEffect(effectErr)
}

func (s *deliveryStep) checkPR() orchestration.GitHubDeliveryResult {
	var pr pullRequest
	if e := s.c.call(s.ctx, s.token, "GET", s.base+"/pulls/"+strconv.FormatInt(s.d.PullRequest, 10), nil, &pr); e != nil {
		return s.readFailure(e, "The pull request could not be checked.")
	}
	if !validPR(pr, s.d) || pr.State != "open" {
		return s.failWith("source_changed", "The pull request changed or closed before its checks were accepted.")
	}
	check, e := s.readPRChecks()
	if e != nil {
		return s.readFailure(e, "The exact-source CI results could not be read.")
	}
	if check.state != workflowPassed {
		return s.applyPRCheck(check)
	}
	feedback, e := s.c.reviewFeedback(s.ctx, s.token, s.base, s.d)
	if e != nil {
		return s.readFailure(e, "Approved review feedback could not be checked.")
	}
	if feedback != "" {
		return s.applyReviewFeedback(feedback)
	}
	if pr.MergeableState == "blocked" || pr.MergeableState == "unknown" || pr.MergeableState == "unstable" {
		s.result.Delivery.Stage = "review"
		return s.wait("Waiting for GitHub repository checks and review requirements.")
	}
	if pr.MergeableState == "behind" || pr.MergeableState == "dirty" {
		return s.failWith("source_changed", "The target branch moved or has conflicts. Review the source before rebasing this delivery.")
	}
	s.next("merge")
	return s.finishEffect(nil)
}

func (s *deliveryStep) mergePR() orchestration.GitHubDeliveryResult {
	path := s.base + "/pulls/" + strconv.FormatInt(s.d.PullRequest, 10)
	var pr pullRequest
	if e := s.c.call(s.ctx, s.token, "GET", path, nil, &pr); e != nil {
		return s.readFailure(e, "The pull request could not be checked before merging.")
	}
	if !validPR(pr, s.d) {
		return s.failWith("source_changed", "The pull request head or target changed. Review the authorized merge source.")
	}
	if !s.reconcile && (pr.MergeableState == "blocked" || pr.MergeableState == "unknown" || pr.MergeableState == "unstable") {
		s.result.Delivery.Stage = "review"
		return s.wait("Waiting for GitHub repository checks and review requirements.")
	}
	var effectErr error
	if s.reconcile {
		if !pr.Merged {
			effectErr = protocolError{uncertain: true}
		} else {
			s.result.Delivery.MergeSHA = pr.MergeSHA
		}
	} else {
		// Re-read exact-head checks immediately before the CAS merge. GitHub's own
		// branch protection remains authoritative; no admin bypass is requested.
		check, e := s.readPRChecks()
		if e != nil {
			s.result.Delivery.Stage = "checks"
			return s.readFailure(e, "Current exact-source CI could not be verified before merging.")
		}
		if check.state != workflowPassed {
			return s.applyPRCheck(check)
		}
		feedback, err := s.c.reviewFeedback(s.ctx, s.token, s.base, s.d)
		if err != nil {
			s.result.Delivery.Stage = "checks"
			return s.readFailure(err, "Approved review feedback could not be checked.")
		}
		if feedback != "" {
			return s.applyReviewFeedback(feedback)
		}
		var merged struct {
			Merged bool   `json:"merged"`
			SHA    string `json:"sha"`
		}
		s.result.Effect = "merge"
		merge := map[string]any{"sha": s.d.HeadSHA, "merge_method": "squash", "commit_title": s.d.CommitTitle()}
		if s.d.IssueNumber > 0 {
			merge["commit_message"] = sourceBody(s.d)
		}
		effectErr = s.c.call(s.ctx, s.token, "PUT", path+"/merge", merge, &merged)
		if effectErr == nil && !merged.Merged {
			effectErr = errors.New("GitHub repository rules did not allow this merge")
		}
		if effectErr == nil {
			s.result.Delivery.MergeSHA = merged.SHA
		}
		if uncertain(effectErr) {
			s.result.Outcome = "unknown"
			s.reconcile = true
			effectErr = s.c.call(s.ctx, s.token, "GET", path, nil, &pr)
			if effectErr == nil && validPR(pr, s.d) && pr.Merged {
				s.result.Delivery.MergeSHA = pr.MergeSHA
			} else {
				effectErr = protocolError{uncertain: true}
			}
		}
	}
	if effectErr == nil {
		if !validSHA(s.result.Delivery.MergeSHA) {
			return s.fail("GitHub did not return an exact merged source version.")
		}
		if s.d.Spec.Mode == "release" {
			s.next("release")
		} else if s.d.Spec.WaitForDeployment {
			s.next("deployment")
		} else {
			s.done()
		}
	}
	return s.finishEffect(effectErr)
}

func (s *deliveryStep) publishRelease() orchestration.GitHubDeliveryResult {
	var effectErr error
	if s.reconcile {
		effectErr = s.c.releaseReceipt(s.ctx, s.token, s.base, s.d, &s.result.Delivery.ReleaseURL)
	} else {
		var tag gitRef
		e := s.c.call(s.ctx, s.token, "GET", s.base+"/git/ref/tags/"+url.PathEscape(s.d.Spec.Tag), nil, &tag)
		if e != nil && !missing(e) {
			return s.fail("The release tag could not be verified.")
		}
		if e == nil && (tag.Object.SHA != s.d.MergeSHA || tag.Object.Type != "commit") {
			return s.fail("The release tag already points to another version. It was not overwritten.")
		}
		var release struct {
			URL string `json:"html_url"`
		}
		s.result.Effect = "release"
		effectErr = s.c.call(s.ctx, s.token, "POST", s.base+"/releases", map[string]any{"tag_name": s.d.Spec.Tag, "target_commitish": s.d.MergeSHA, "name": s.d.Spec.Tag, "body": sourceBody(s.d) + "\n\nPull request: " + s.d.PullRequestURL, "draft": false, "prerelease": s.d.Spec.Prerelease}, &release)
		if effectErr == nil {
			s.result.Delivery.ReleaseURL = release.URL
			effectErr = s.c.releaseReceipt(s.ctx, s.token, s.base, s.d, &s.result.Delivery.ReleaseURL)
			if effectErr != nil {
				s.result.Outcome = "unknown"
				s.reconcile = true
			}
		}
		if uncertain(effectErr) {
			s.result.Outcome = "unknown"
			s.reconcile = true
			effectErr = s.c.releaseReceipt(s.ctx, s.token, s.base, s.d, &s.result.Delivery.ReleaseURL)
		}
	}
	if effectErr == nil {
		if s.d.Spec.WaitForDeployment {
			s.next("deployment")
		} else {
			s.done()
		}
	}
	return s.finishEffect(effectErr)
}

func (s *deliveryStep) checkDeployment() orchestration.GitHubDeliveryResult {
	check, e := s.c.checks(s.ctx, s.token, s.base, s.d.MergeSHA, s.d.DeploymentWorkflowID, "push")
	if e != nil {
		return s.readFailure(e, "The exact merged-version deployment could not be read.")
	}
	s.result.Delivery.CheckURL = check.url(s.d.Repository)
	switch check.state {
	case workflowPending:
		return s.wait("Waiting for deployment.")
	case workflowNeedsInspection:
		return s.failWith("deployment_inspection", "Deployment did not pass for the merged version. Review the workflow before checking again.")
	}
	var pages struct {
		URL string `json:"html_url"`
	}
	if e = s.c.call(s.ctx, s.token, "GET", s.base+"/pages", nil, &pages); e == nil && strings.HasPrefix(pages.URL, "https://") {
		s.result.Delivery.DeploymentURL = pages.URL
	}
	s.done()
	return s.finishEffect(nil)
}

func (c *Client) Step(ctx context.Context, d orchestration.GitHubDelivery, ref string) orchestration.GitHubDeliveryResult {
	ctx, cancel := context.WithTimeout(ctx, 90*time.Second)
	defer cancel()
	s := &deliveryStep{
		c:         c,
		ctx:       ctx,
		base:      "/repos/" + d.Repository,
		d:         d,
		result:    orchestration.GitHubDeliveryResult{Delivery: d},
		reconcile: d.Reconcile && d.VisibleWriteStage(),
	}
	credential, e := c.credentials.Read(ref)
	if e != nil || credential.ActorID != d.ActorID {
		return s.failWith("credential", "The authorized GitHub account credential is unavailable.")
	}
	s.token = credential.Token
	var repo repository
	if e = c.call(ctx, s.token, "GET", s.base, nil, &repo); e != nil {
		return s.readFailure(e, "Reconnect the repository before continuing delivery.")
	}
	if repo.ID != d.RepositoryID || repo.Private != d.Private || !strings.EqualFold(repo.FullName, d.Repository) || (!repo.Permissions.Push && !s.reconcile) {
		return s.failWith("repository_changed", "Repository identity, visibility, or current write permission no longer matches the authorization.")
	}
	var actor githubActor
	if e = c.call(ctx, s.token, "GET", "/user", nil, &actor); e != nil {
		return s.readFailure(e, "Reconnect the authorized GitHub account.")
	}
	if actor.ID != d.ActorID {
		return s.failWith("credential", "The GitHub account no longer matches the authorized actor.")
	}
	switch d.Stage {
	case "prepare":
		return s.prepare()
	case "update_branch":
		return s.updateBranch()
	case "branch":
		return s.createBranch()
	case "pull_request":
		return s.createPR()
	case "checks", "review":
		return s.checkPR()
	case "merge":
		return s.mergePR()
	case "release":
		return s.publishRelease()
	case "deployment":
		return s.checkDeployment()
	default:
		return s.fail("The recorded GitHub delivery stage is unsupported.")
	}
}

func validSHA(s string) bool {
	if len(s) != 40 {
		return false
	}
	for _, r := range s {
		if !(r >= '0' && r <= '9' || r >= 'a' && r <= 'f') {
			return false
		}
	}
	return true
}

type pullRequest struct {
	MergeableState string `json:"mergeable_state"`
	Number         int64  `json:"number"`
	URL            string `json:"html_url"`
	Body           string `json:"body"`
	State          string `json:"state"`
	Merged         bool   `json:"merged"`
	MergeSHA       string `json:"merge_commit_sha"`
	User           struct {
		ID int64 `json:"id"`
	} `json:"user"`
	Head struct {
		SHA  string `json:"sha"`
		Ref  string `json:"ref"`
		Repo struct {
			ID int64 `json:"id"`
		} `json:"repo"`
	} `json:"head"`
	Base struct {
		Ref  string `json:"ref"`
		Repo struct {
			ID int64 `json:"id"`
		} `json:"repo"`
	} `json:"base"`
}

func validPR(pr pullRequest, d orchestration.GitHubDelivery) bool {
	return pr.Number > 0 && (d.PullRequest == 0 || pr.Number == d.PullRequest) && pr.User.ID == d.ActorID && pr.Head.SHA == d.HeadSHA && pr.Head.Ref == d.Branch && pr.Head.Repo.ID == d.RepositoryID && pr.Base.Repo.ID == d.RepositoryID && pr.Base.Ref == d.Spec.BaseBranch && strings.Contains(pr.Body, marker(d))
}
func (c *Client) findPullRequest(ctx context.Context, token, base string, d orchestration.GitHubDelivery, out *pullRequest) error {
	var pulls []pullRequest
	path := base + "/pulls?state=all&per_page=100&head=" + url.QueryEscape(strings.Split(d.Repository, "/")[0]+":"+d.Branch)
	if e := c.call(ctx, token, "GET", path, nil, &pulls); e != nil {
		return e
	}
	matches := 0
	for _, pr := range pulls {
		if validPR(pr, d) {
			*out = pr
			matches++
		}
	}
	if matches != 1 {
		return protocolError{uncertain: true}
	}
	return nil
}
func (c *Client) releaseReceipt(ctx context.Context, token, base string, d orchestration.GitHubDelivery, out *string) error {
	var release struct {
		URL    string `json:"html_url"`
		Body   string `json:"body"`
		Draft  bool   `json:"draft"`
		Tag    string `json:"tag_name"`
		Author struct {
			ID int64 `json:"id"`
		} `json:"author"`
	}
	if e := c.call(ctx, token, "GET", base+"/releases/tags/"+url.PathEscape(d.Spec.Tag), nil, &release); e != nil {
		return e
	}
	var tag gitRef
	if e := c.call(ctx, token, "GET", base+"/git/ref/tags/"+url.PathEscape(d.Spec.Tag), nil, &tag); e != nil {
		return e
	}
	if release.Draft || release.Tag != d.Spec.Tag || release.Author.ID != d.ActorID || !strings.Contains(release.Body, marker(d)) || tag.Object.SHA != d.MergeSHA || tag.Object.Type != "commit" {
		return errors.New("The release receipt does not match its exact source")
	}
	*out = release.URL
	return nil
}
