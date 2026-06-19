import React, { useState, useEffect, useRef } from 'react';
import './ProgressStepper.css';

/**
 * ProgressStepper - Vertical timeline showing AI Agent execution steps.
 *
 * Props:
 *  @param {Array<{message: string, status: string}>} steps - Array of step objects
 *  @param {boolean} isClosed - Whether the progress control is closed
 */
export default function ProgressStepper({ steps = [], isClosed = false }) {
  const [isCollapsed, setIsCollapsed] = useState(false);
  const [prevStepCount, setPrevStepCount] = useState(0);
  const stepsRef = useRef(null);

  // Auto-collapse when isClosed=true and all steps are COMPLETED
  useEffect(() => {
    if (isClosed && steps.length > 0) {
      const allCompleted = steps.every((s) => s.status === 'COMPLETED');
      if (allCompleted) {
        // Brief delay so user sees final state before collapsing
        const timer = setTimeout(() => setIsCollapsed(true), 600);
        return () => clearTimeout(timer);
      }
    }
  }, [isClosed, steps]);

  // Track new steps for staggered animation
  useEffect(() => {
    setPrevStepCount(steps.length);
  }, [steps.length]);

  if (!steps || steps.length === 0) {
    return null;
  }

  const completedCount = steps.filter((s) => s.status === 'COMPLETED').length;
  const erroredCount = steps.filter((s) => s.status === 'ERRORED').length;
  const hasError = erroredCount > 0;

  // Build summary text
  const getSummaryText = () => {
    if (hasError) {
      return `Completed ${completedCount} of ${steps.length} steps`;
    }
    return `Completed ${completedCount} steps`;
  };

  const getSummaryIcon = () => {
    if (hasError) return '⚠️';
    return '✅';
  };

  // Collapsed view
  if (isCollapsed) {
    return (
      <div className="progress-stepper">
        <div
          className="progress-stepper-summary"
          onClick={() => setIsCollapsed(false)}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => e.key === 'Enter' && setIsCollapsed(false)}
          aria-expanded={false}
          aria-label="Expand progress steps"
        >
          <span className="progress-stepper-summary-text">
            <span className="progress-stepper-summary-icon">{getSummaryIcon()}</span>
            {getSummaryText()}
          </span>
          <span className="progress-stepper-toggle">Show</span>
        </div>
      </div>
    );
  }

  // Expanded view
  return (
    <div className="progress-stepper">
      {isClosed && (
        <div
          className="progress-stepper-summary"
          onClick={() => setIsCollapsed(true)}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => e.key === 'Enter' && setIsCollapsed(true)}
          aria-expanded={true}
          aria-label="Collapse progress steps"
        >
          <span className="progress-stepper-summary-text">
            <span className="progress-stepper-summary-icon">{getSummaryIcon()}</span>
            {getSummaryText()}
          </span>
          <span className="progress-stepper-toggle">Hide</span>
        </div>
      )}
      <ul className="progress-stepper-steps" ref={stepsRef}>
        {steps.map((step, index) => {
          const statusClass = step.status === 'COMPLETED'
            ? 'completed'
            : step.status === 'IN_PROGRESS'
              ? 'in-progress'
              : 'errored';

          // Stagger animation for new steps
          const animDelay = index >= prevStepCount
            ? `${(index - prevStepCount) * 0.1}s`
            : '0s';

          return (
            <li
              key={index}
              className={`progress-step progress-step--${statusClass}`}
              style={{ animationDelay: animDelay }}
            >
              <span className={`progress-step-icon progress-step-icon--${statusClass}`} />
              <span className="progress-step-text">{step.message}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
